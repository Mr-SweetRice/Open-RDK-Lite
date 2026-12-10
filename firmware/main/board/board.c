#include "board.h"

#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "driver/ledc.h"
#include "driver/pulse_cnt.h"
#include "driver/rmt_tx.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "sdkconfig.h"

// Pinagem de referência para a ESP32-S3-DevKitC-1.
static const int motor_pins[MOTOR_COUNT][2] = {{4, 5}, {6, 7}, {8, 9}, {14, 15}};
static const int encoder_pins[MOTOR_COUNT][2] = {{12, 13}, {10, 11}, {16, 17}, {18, 21}};
enum { SDA_PIN = 1, SCL_PIN = 2, SLEEP_PIN = 47, PWM_MAX = 1023 };

_Static_assert(CONFIG_RDK_RGB_GPIO == -1 || CONFIG_RDK_RGB_GPIO == 48 ||
               (CONFIG_RDK_RGB_GPIO >= 38 && CONFIG_RDK_RGB_GPIO <= 42),
               "RGB GPIO must be -1, 38-42, or 48 with this board wiring");

static pcnt_unit_handle_t encoders[MOTOR_COUNT];
static i2c_master_bus_handle_t imu_bus;
static i2c_master_dev_handle_t imu;
static int64_t next_imu_probe_us;
static rmt_channel_handle_t rgb_channel;
static rmt_encoder_handle_t rgb_encoder;

static void init_encoder(unsigned motor)
{
    const pcnt_unit_config_t unit = {
        .low_limit = -30000,
        .high_limit = 30000,
        .flags.accum_count = true,
    };
    ESP_ERROR_CHECK(pcnt_new_unit(&unit, &encoders[motor]));
    const pcnt_glitch_filter_config_t filter = {.max_glitch_ns = 1000};
    ESP_ERROR_CHECK(pcnt_unit_set_glitch_filter(encoders[motor], &filter));

    for (unsigned signal = 0; signal < 2; ++signal) {
        const pcnt_chan_config_t pins = {
            .edge_gpio_num = encoder_pins[motor][signal],
            .level_gpio_num = encoder_pins[motor][1 - signal],
        };
        pcnt_channel_handle_t channel;
        ESP_ERROR_CHECK(pcnt_new_channel(encoders[motor], &pins, &channel));
        ESP_ERROR_CHECK(pcnt_channel_set_edge_action(channel,
            signal == 0 ? PCNT_CHANNEL_EDGE_ACTION_DECREASE : PCNT_CHANNEL_EDGE_ACTION_INCREASE,
            signal == 0 ? PCNT_CHANNEL_EDGE_ACTION_INCREASE : PCNT_CHANNEL_EDGE_ACTION_DECREASE));
        ESP_ERROR_CHECK(pcnt_channel_set_level_action(channel,
            PCNT_CHANNEL_LEVEL_ACTION_KEEP, PCNT_CHANNEL_LEVEL_ACTION_INVERSE));
    }

    ESP_ERROR_CHECK(pcnt_unit_add_watch_point(encoders[motor], unit.low_limit));
    ESP_ERROR_CHECK(pcnt_unit_add_watch_point(encoders[motor], unit.high_limit));
    ESP_ERROR_CHECK(pcnt_unit_enable(encoders[motor]));
    ESP_ERROR_CHECK(pcnt_unit_clear_count(encoders[motor]));
    ESP_ERROR_CHECK(pcnt_unit_start(encoders[motor]));
}

static void init_rgb(void)
{
    const int pin = CONFIG_RDK_RGB_GPIO;
    if (pin < 0) {
        return;
    }
    const rmt_tx_channel_config_t channel = {
        .gpio_num = pin,
        .clk_src = RMT_CLK_SRC_DEFAULT,
        .resolution_hz = 10000000,
        .mem_block_symbols = 64,
        .trans_queue_depth = 1,
    };
    const rmt_bytes_encoder_config_t encoder = {
        .bit0 = {.level0 = 1, .duration0 = 4, .level1 = 0, .duration1 = 9},
        .bit1 = {.level0 = 1, .duration0 = 8, .level1 = 0, .duration1 = 5},
        .flags.msb_first = true,
    };
    if (rmt_new_tx_channel(&channel, &rgb_channel) != ESP_OK) {
        rgb_channel = NULL;
        return;
    }
    ESP_ERROR_CHECK(rmt_new_bytes_encoder(&encoder, &rgb_encoder));
    ESP_ERROR_CHECK(rmt_enable(rgb_channel));
}

void board_init(void)
{
    ESP_ERROR_CHECK(gpio_set_level(SLEEP_PIN, 0));
    ESP_ERROR_CHECK(gpio_set_direction(SLEEP_PIN, GPIO_MODE_OUTPUT));

    const ledc_timer_config_t timer = {
        .speed_mode = LEDC_LOW_SPEED_MODE,
        .duty_resolution = LEDC_TIMER_10_BIT,
        .timer_num = LEDC_TIMER_0,
        .freq_hz = 20000,
        .clk_cfg = LEDC_AUTO_CLK,
    };
    ESP_ERROR_CHECK(ledc_timer_config(&timer));

    for (unsigned motor = 0; motor < MOTOR_COUNT; ++motor) {
        for (unsigned input = 0; input < 2; ++input) {
            const ledc_channel_config_t channel = {
                .gpio_num = motor_pins[motor][input],
                .speed_mode = LEDC_LOW_SPEED_MODE,
                .channel = 2 * motor + input,
                .timer_sel = LEDC_TIMER_0,
            };
            ESP_ERROR_CHECK(ledc_channel_config(&channel));
        }
        init_encoder(motor);
    }

    const i2c_master_bus_config_t bus = {
        .i2c_port = I2C_NUM_0,
        .sda_io_num = SDA_PIN,
        .scl_io_num = SCL_PIN,
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7,
        .flags.enable_internal_pullup = true,
    };
    ESP_ERROR_CHECK(i2c_new_master_bus(&bus, &imu_bus));
    init_rgb();
}

void board_enable_motors(void)
{
    ESP_ERROR_CHECK(gpio_set_level(SLEEP_PIN, 1));
    vTaskDelay(pdMS_TO_TICKS(2));
}

void board_set_motor(unsigned motor, int power)
{
    const ledc_channel_t active = 2 * motor + (power < 0);
    const ledc_channel_t inactive = 2 * motor + (power >= 0);
    const unsigned magnitude = power < 0 ? -power : power;
    ESP_ERROR_CHECK(ledc_stop(LEDC_LOW_SPEED_MODE, inactive, 0));
    if (magnitude == 0) {
        ESP_ERROR_CHECK(ledc_stop(LEDC_LOW_SPEED_MODE, active, 0));
    } else {
        const unsigned duty = (magnitude * PWM_MAX + 50) / 100;
        ESP_ERROR_CHECK(ledc_set_duty(LEDC_LOW_SPEED_MODE, active, duty));
        ESP_ERROR_CHECK(ledc_update_duty(LEDC_LOW_SPEED_MODE, active));
    }
}

void board_brake_motor(unsigned motor)
{
    // DRV8833: both inputs high short the motor through the bridge.
    ESP_ERROR_CHECK(ledc_stop(LEDC_LOW_SPEED_MODE, 2 * motor, 1));
    ESP_ERROR_CHECK(ledc_stop(LEDC_LOW_SPEED_MODE, 2 * motor + 1, 1));
}

int board_encoder(unsigned motor)
{
    int count;
    ESP_ERROR_CHECK(pcnt_unit_get_count(encoders[motor], &count));
    return count;
}

static esp_err_t imu_read(uint8_t reg, uint8_t *data, size_t length)
{
    return i2c_master_transmit_receive(imu, &reg, 1, data, length, 20);
}

static esp_err_t start_imu(void)
{
    for (uint8_t address = 0x68; address <= 0x69; ++address) {
        if (i2c_master_probe(imu_bus, address, 20) != ESP_OK) {
            continue;
        }
        const i2c_device_config_t device = {
            .dev_addr_length = I2C_ADDR_BIT_LEN_7,
            .device_address = address,
            .scl_speed_hz = 100000,
        };
        if (i2c_master_bus_add_device(imu_bus, &device, &imu) != ESP_OK) {
            continue;
        }
        uint8_t id;
        const uint8_t wake[] = {0x6b, 0x01};
        const uint8_t setup[] = {0x1a, 0x03, 0x00, 0x00};
        if (imu_read(0x75, &id, 1) == ESP_OK && id == 0x68 &&
            i2c_master_transmit(imu, wake, sizeof(wake), 20) == ESP_OK) {
            vTaskDelay(pdMS_TO_TICKS(30));
            if (i2c_master_transmit(imu, setup, sizeof(setup), 20) == ESP_OK) {
                return ESP_OK;
            }
        }
        ESP_ERROR_CHECK(i2c_master_bus_rm_device(imu));
        imu = NULL;
    }
    return ESP_ERR_NOT_FOUND;
}

static int16_t read_be16(const uint8_t *data)
{
    return (int16_t)((uint16_t)data[0] << 8 | data[1]);
}

void board_read_imu(imu_sample_t *sample)
{
    *sample = (imu_sample_t){0};
    if (!imu) {
        const int64_t now = esp_timer_get_time();
        if (now < next_imu_probe_us) {
            return;
        }
        next_imu_probe_us = now + 1000000;
        if (start_imu() != ESP_OK) {
            return;
        }
    }

    uint8_t data[14];
    if (imu_read(0x3b, data, sizeof(data)) != ESP_OK) {
        ESP_ERROR_CHECK(i2c_master_bus_rm_device(imu));
        imu = NULL;
        next_imu_probe_us = esp_timer_get_time() + 1000000;
        return;
    }
    for (unsigned axis = 0; axis < 3; ++axis) {
        sample->accel[axis] = read_be16(&data[2 * axis]);
        sample->gyro[axis] = read_be16(&data[8 + 2 * axis]);
    }
    sample->valid = true;
}

bool board_set_rgb(const uint8_t rgb[3])
{
    if (!rgb_channel) {
        return false;
    }
    static uint8_t grb[3];
    const rmt_transmit_config_t tx = {0};
    if (rmt_tx_wait_all_done(rgb_channel, 5) != ESP_OK) {
        return false;
    }
    grb[0] = rgb[1];
    grb[1] = rgb[0];
    grb[2] = rgb[2];
    return rmt_transmit(rgb_channel, rgb_encoder, grb, sizeof(grb), &tx) == ESP_OK;
}
