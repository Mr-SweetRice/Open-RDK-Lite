#include "wifi_link.h"

#include <errno.h>
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>

#include "esp_event.h"
#include "esp_netif.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "lwip/sockets.h"
#include "nvs.h"
#include "sdkconfig.h"

enum { TCP_PORT = 42192, UDP_PORT = 42193 };
static const char discovery_request[] = "RDK-LITE DISCOVER 1";
static const char discovery_response[] = "RDK-LITE TUNER 1";
static esp_netif_t *station;
static int listener = -1, discovery = -1;
static atomic_bool reconnect, has_ip;
static atomic_int disconnect_reason;
static int64_t next_connect;
typedef struct {
    char ssid[33];
    char password[64];
} credentials_t;
static credentials_t credentials;
static char control_key[65];
static char controller_name[49] = "Open-RDK Lite";
static nvs_handle_t wifi_store;
static bool storage_ready;
static atomic_bool scan_done;
static bool scanning;
static bool scan_pending;
static bool scan_failed;
static int64_t scan_deadline;
static wifi_ap_record_t scan_records[32];
static uint16_t scan_count;
static const char hex_digit[] = "0123456789abcdef";

static void wifi_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    if (base == WIFI_EVENT && id == WIFI_EVENT_SCAN_DONE) {
        atomic_store(&scan_done, true);
    } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
        const wifi_event_sta_disconnected_t *event = data;
        atomic_store(&has_ip, false);
        atomic_store(&disconnect_reason, event->reason);
        atomic_store(&reconnect, true);
    } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
        atomic_store(&disconnect_reason, 0);
        atomic_store(&has_ip, true);
    }
}

static int bind_socket(int type, uint16_t port)
{
    int fd = socket(AF_INET, type, 0);
    if (fd < 0) {
        return -1;
    }
    const struct sockaddr_in addr = {
        .sin_family = AF_INET, .sin_port = htons(port), .sin_addr.s_addr = INADDR_ANY,
    };
    if (fcntl(fd, F_SETFL, O_NONBLOCK) < 0 ||
        bind(fd, (const struct sockaddr *)&addr, sizeof(addr)) < 0) {
        close(fd);
        return -1;
    }
    return fd;
}

static void write_hex(char *out, const uint8_t *bytes, size_t length)
{
    for (size_t i = 0; i < length; ++i) {
        out[2 * i] = hex_digit[bytes[i] >> 4];
        out[2 * i + 1] = hex_digit[bytes[i] & 15];
    }
    out[2 * length] = '\0';
}

static bool read_hex(char *out, size_t capacity, const char *text, size_t length)
{
    if (!length || length % 2 || length / 2 >= capacity) return false;
    for (size_t i = 0; i < length; i += 2) {
        const char *high = strchr(hex_digit, text[i]);
        const char *low = strchr(hex_digit, text[i + 1]);
        if (!high || !low) return false;
        out[i / 2] = (char)((high - hex_digit) * 16 + (low - hex_digit));
        if (!out[i / 2]) return false;
    }
    out[length / 2] = '\0';
    return true;
}

static bool valid_key(const char *key)
{
    const size_t size = strlen(key);
    if (size < 16 || size > 64) return false;
    for (size_t i = 0; i < size; ++i) {
        if (key[i] < '!' || key[i] > '~') return false;
    }
    return true;
}

static void load_network(void)
{
    storage_ready = nvs_open("rdk_wifi", NVS_READWRITE, &wifi_store) == ESP_OK;
    // Remove only the obsolete hotspot password on upgrade.
    if (storage_ready && nvs_erase_key(wifi_store, "ap_pass") == ESP_OK)
        nvs_commit(wifi_store);
    char saved_name[sizeof(controller_name)];
    size_t name_size = sizeof(saved_name);
    if (storage_ready && nvs_get_str(wifi_store, "name", saved_name, &name_size) == ESP_OK &&
        saved_name[0]) {
        strcpy(controller_name, saved_name);
    }
    credentials_t saved;
    size_t size = sizeof(saved);
    if (storage_ready && nvs_get_blob(wifi_store, "network", &saved, &size) == ESP_OK &&
        size == sizeof(saved) && saved.ssid[0] && !saved.ssid[32] && !saved.password[63] &&
        strlen(saved.password) >= 8) {
        credentials = saved;
    } else if (strlen(CONFIG_RDK_WIFI_SSID) <= 32 && strlen(CONFIG_RDK_WIFI_PASSWORD) <= 63) {
        memcpy(credentials.ssid, CONFIG_RDK_WIFI_SSID, strlen(CONFIG_RDK_WIFI_SSID));
        memcpy(credentials.password, CONFIG_RDK_WIFI_PASSWORD, strlen(CONFIG_RDK_WIFI_PASSWORD));
    }
}

static void load_key(void)
{
    const char *factory_key = CONFIG_RDK_WIFI_TOKEN;
    if (valid_key(factory_key)) {
        strcpy(control_key, factory_key);
        return;
    }
    if (!storage_ready) return;
    size_t size = sizeof(control_key);
    if (nvs_get_str(wifi_store, "key", control_key, &size) == ESP_OK && valid_key(control_key)) return;

    uint8_t bytes[16];
    esp_fill_random(bytes, sizeof(bytes));
    write_hex(control_key, bytes, sizeof(bytes));
    if (nvs_set_str(wifi_store, "key", control_key) != ESP_OK || nvs_commit(wifi_store) != ESP_OK) {
        control_key[0] = '\0';
    }
}

static esp_err_t apply_station(const credentials_t *network)
{
    if (network->ssid[0]) {
        wifi_config_t config = {0};
        memcpy(config.sta.ssid, network->ssid, strlen(network->ssid));
        memcpy(config.sta.password, network->password, strlen(network->password));
        config.sta.threshold.authmode = WIFI_AUTH_WPA2_PSK;
        config.sta.scan_method = WIFI_ALL_CHANNEL_SCAN;
        const esp_err_t err = esp_wifi_set_config(WIFI_IF_STA, &config);
        if (err != ESP_OK) return err;
    }
    const esp_err_t err = esp_wifi_start();
    if (err == ESP_OK) esp_wifi_set_ps(WIFI_PS_NONE);
    return err;
}

esp_err_t wifi_link_start(void)
{
    load_network();

    esp_err_t err = esp_netif_init();
    if (err != ESP_OK) return err;
    err = esp_event_loop_create_default();
    if (err != ESP_OK) return err;
    station = esp_netif_create_default_wifi_sta();
    if (!station) return ESP_ERR_NO_MEM;
    wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
    init.nvs_enable = false; // Keep credentials outside the Wi-Fi driver's NVS.
    err = esp_wifi_init(&init);
    if (err != ESP_OK) return err;
    err = esp_event_handler_register(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, wifi_event, NULL);
    if (err != ESP_OK) return err;
    err = esp_event_handler_register(WIFI_EVENT, WIFI_EVENT_SCAN_DONE, wifi_event, NULL);
    if (err != ESP_OK) return err;
    err = esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, wifi_event, NULL);
    if (err != ESP_OK) return err;

    err = esp_wifi_set_mode(WIFI_MODE_STA);
    if (err != ESP_OK) return err;
    err = esp_wifi_set_storage(WIFI_STORAGE_RAM);
    if (err != ESP_OK) return err;
    err = apply_station(&credentials);
    if (err != ESP_OK) return err;
    load_key();
    atomic_store(&reconnect, true);

    listener = bind_socket(SOCK_STREAM, TCP_PORT);
    discovery = bind_socket(SOCK_DGRAM, UDP_PORT);
    if (listener < 0 || discovery < 0 || listen(listener, 1) < 0) {
        if (listener >= 0) close(listener);
        if (discovery >= 0) close(discovery);
        listener = discovery = -1;
        return ESP_FAIL;
    }
    return ESP_OK;
}

int wifi_link_poll(void)
{
    const int64_t now = esp_timer_get_time();
    if (scan_pending) {
        const esp_err_t result = esp_wifi_scan_start(NULL, false);
        if (result == ESP_OK) {
            scanning = true;
            scan_pending = false;
        } else if (result != ESP_ERR_WIFI_STATE || now >= scan_deadline) {
            scan_pending = false;
            scan_failed = true;
        }
    }
    if (scanning && atomic_exchange(&scan_done, false)) {
        scan_count = sizeof(scan_records) / sizeof(scan_records[0]);
        if (esp_wifi_scan_get_ap_records(&scan_count, scan_records) != ESP_OK) {
            esp_wifi_clear_ap_list();
            scan_count = 0;
            scan_failed = true;
        }
        scanning = false;
    }
    if (listener < 0 || !credentials.ssid[0] || !control_key[0]) {
        return -1;
    }
    if (!scan_pending && !scanning && now >= next_connect && atomic_exchange(&reconnect, false)) {
        next_connect = now + 3000000;
        if (esp_wifi_connect() != ESP_OK) {
            atomic_store(&reconnect, true);
        }
    }

    struct sockaddr_in peer;
    socklen_t peer_size = sizeof(peer);
    char probe[64];
    const int received = recvfrom(discovery, probe, sizeof(probe), 0,
                                  (struct sockaddr *)&peer, &peer_size);
    if (received == sizeof(discovery_request) - 1 &&
        !memcmp(probe, discovery_request, sizeof(discovery_request) - 1)) {
        sendto(discovery, discovery_response, sizeof(discovery_response) - 1, 0,
               (const struct sockaddr *)&peer, peer_size);
    }

    int fd = accept(listener, NULL, NULL);
    if (fd >= 0) {
        int one = 1;
        if (fcntl(fd, F_SETFL, O_NONBLOCK) < 0 ||
            setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one)) < 0) {
            close(fd);
            fd = -1;
        }
    }
    return fd;
}

// Zero means that the receive buffer is empty; -1 means the client is gone.
int wifi_link_read(int fd, uint8_t *bytes, size_t capacity)
{
    const int received = recv(fd, bytes, capacity, 0);
    if (received > 0) {
        return received;
    }
    return received < 0 && (errno == EWOULDBLOCK || errno == EAGAIN || errno == EINTR) ? 0 : -1;
}

bool wifi_link_write(int fd, const uint8_t *bytes, size_t length)
{
    return length == 0 || send(fd, bytes, length, 0) == (int)length;
}

void wifi_link_close(int fd)
{
    if (fd >= 0) close(fd);
}

const char *wifi_link_key(void)
{
    return control_key;
}

static bool current_ip(esp_netif_ip_info_t *info)
{
    return listener >= 0 && station && atomic_load(&has_ip) &&
        esp_netif_get_ip_info(station, info) == ESP_OK && info->ip.addr;
}

void wifi_link_status(char *out, size_t length)
{
    esp_netif_ip_info_t info;
    if (current_ip(&info)) {
        snprintf(out, length, "WIFI," IPSTR ",%d", IP2STR(&info.ip), TCP_PORT);
    } else {
        snprintf(out, length, "WIFI,OFFLINE,%d", atomic_load(&disconnect_reason));
    }
}

void wifi_link_get_config(char *out, size_t length)
{
    char ssid[65], ip[16] = "-";
    write_hex(ssid, (const uint8_t *)credentials.ssid, strlen(credentials.ssid));
    esp_netif_ip_info_t info;
    if (current_ip(&info)) snprintf(ip, sizeof(ip), IPSTR, IP2STR(&info.ip));
    snprintf(out, length, "WC1,%s,%s,%d", ssid, ip, atomic_load(&disconnect_reason));
}

const char *wifi_link_set_config(const char *args)
{
    if (scanning || scan_pending) return "ERR SCAN";
    credentials_t next = {0};
    const char *separator = strchr(args, ' ');
    if (!separator || !read_hex(next.ssid, sizeof(next.ssid), args, separator - args) ||
        !read_hex(next.password, sizeof(next.password), separator + 1, strlen(separator + 1)) ||
        strlen(next.password) < 8) return "ERR WIFI INPUT";
    if (!storage_ready) return "ERR NVS";
    if (listener < 0 || !control_key[0] || esp_wifi_stop() != ESP_OK) return "ERR WIFI DRIVER";

    atomic_store(&has_ip, false);
    atomic_store(&disconnect_reason, 0);
    const esp_err_t applied = apply_station(&next);
    const bool saved = applied == ESP_OK &&
        nvs_set_blob(wifi_store, "network", &next, sizeof(next)) == ESP_OK &&
        nvs_commit(wifi_store) == ESP_OK;
    if (saved) {
        credentials = next;
    } else {
        if (applied == ESP_OK) esp_wifi_stop();
        apply_station(&credentials);
    }
    next_connect = 0;
    atomic_store(&reconnect, true);
    if (applied != ESP_OK) return "ERR WIFI DRIVER";
    return saved ? "OK" : "ERR NVS";
}

const char *wifi_link_scan(int index, char *out, size_t length)
{
    if (index == -2) {
        if (scanning || scan_pending) return "OK";
        if (listener < 0) return "ERR SCAN";
        atomic_store(&scan_done, false);
        scan_count = 0;
        scan_failed = false;
        scan_pending = true;
        scan_deadline = esp_timer_get_time() + 4000000;
        // Association and a manual scan cannot run at the same time.
        // Preserve an established link and resume pending reconnects after the scan.
        if (!atomic_load(&has_ip)) {
            esp_wifi_disconnect();
            atomic_store(&reconnect, true);
        }
        return "OK";
    }
    if (scanning || scan_pending) return "SCAN,BUSY";
    if (scan_failed) return "ERR SCAN";
    if (index == -1) {
        snprintf(out, length, "SCAN,%u", scan_count);
        return out;
    }
    if (index >= scan_count) return "ERR SCAN";
    const wifi_ap_record_t *record = &scan_records[index];
    char ssid[65];
    write_hex(ssid, record->ssid, strnlen((const char *)record->ssid, 32));
    snprintf(out, length, "AP,%s,%d", ssid, record->rssi);
    return out;
}

const char *controller_name_command(const char *command, char *out, size_t length)
{
    if (!strcmp(command, "GET")) {
        char encoded[2 * sizeof(controller_name)];
        write_hex(encoded, (const uint8_t *)controller_name, strlen(controller_name));
        snprintf(out, length, "NAME,%s", encoded);
        return out;
    }
    char name[sizeof(controller_name)];
    if (strncmp(command, "SET ", 4) ||
        !read_hex(name, sizeof(name), command + 4, strlen(command + 4))) return "ERR NAME";
    bool visible = false;
    for (const unsigned char *ch = (const unsigned char *)name; *ch; ++ch) {
        if (*ch < 32 || *ch == 127) return "ERR NAME";
        visible |= *ch != ' ';
    }
    if (!visible) return "ERR NAME";
    if (!storage_ready || nvs_set_str(wifi_store, "name", name) != ESP_OK ||
        nvs_commit(wifi_store) != ESP_OK) return "ERR NVS";
    strcpy(controller_name, name);
    return "OK";
}
