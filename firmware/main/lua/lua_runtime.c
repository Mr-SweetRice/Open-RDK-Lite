#include "lua_runtime.h"

#include <ctype.h>
#include <math.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "board.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "lauxlib.h"
#include "lua.h"
#include "lualib.h"
#include "nvs.h"
#include "nvs_flash.h"

enum { SLOT_COUNT = 8, SOURCE_LIMIT = 16384, NAME_LIMIT = 32, CHUNK = 80, TRACE_LIMIT = 400,
       LUA_HEAP_LIMIT = 56 * 1024, RUNNING = 1, DONE, FAILED, STOPPED };
enum { MODE_RPM = 1, MODE_ANGLE, MODE_PWM, MODE_RELATIVE };

typedef struct {
    char name[NAME_LIMIT + 1];
    char source[SOURCE_LIMIT + 1];
} script_t;

typedef struct {
    size_t heap, peak;
    int64_t deadline, last_yield;
    float track, wheel[4];
    unsigned angle_motors;
} runtime_t;

static const char *const states[] = {"IDLE", "RUN", "DONE", "FAIL", "STOP"};
static TaskHandle_t vm_task;
static nvs_handle_t store;
static bool storage_ready;
static script_t script;
static unsigned upload_id, source_size, received, run_id;
static atomic_int state, trace_count, last_peak;
static uint16_t trace[TRACE_LIMIT];
static atomic_bool stopped, network_run;
static char failure[164];

bool rdk_lua_busy(void) { return atomic_load(&state) == RUNNING; }
void rdk_lua_cancel(void) { if (rdk_lua_busy()) atomic_store(&stopped, true); }
void rdk_lua_network_lost(void) { if (atomic_load(&network_run)) rdk_lua_cancel(); }

static runtime_t *context(lua_State *L)
{
    void *arg;
    lua_getallocf(L, &arg);
    return arg;
}

static void *allocate(void *arg, void *ptr, size_t old_size, size_t size)
{
    runtime_t *rt = arg;
    if (!ptr) old_size = 0;
    if (!size) {
        free(ptr);
        rt->heap -= old_size;
        return NULL;
    }
    const size_t next = rt->heap - old_size + size;
    if (next > LUA_HEAP_LIMIT) return NULL;
    void *result = realloc(ptr, size);
    if (result) {
        rt->heap = next;
        if (next > rt->peak) rt->peak = next;
    }
    return result;
}

static void checkpoint(lua_State *L)
{
    runtime_t *rt = context(L);
    if (atomic_load(&stopped)) luaL_error(L, "Execução interrompida");
    const int64_t now = esp_timer_get_time();
    if (now >= rt->deadline) luaL_error(L, "Tempo limite de 180 s excedido");
    if (now - rt->last_yield >= 3000) {
        rt->last_yield = now;
        if (rt->angle_motors) rdk_execution_keep_angles();
        vTaskDelay(1);
    }
}

static void instruction_hook(lua_State *L, lua_Debug *debug)
{
    (void)debug;
    checkpoint(L);
}

static double number(lua_State *L, int arg, double lo, double hi)
{
    const double value = luaL_checknumber(L, arg);
    luaL_argcheck(L, isfinite(value) && value >= lo && value <= hi, arg, "fora da faixa");
    return value;
}

static int integer(lua_State *L, int arg, int lo, int hi)
{
    const lua_Integer value = luaL_checkinteger(L, arg);
    luaL_argcheck(L, value >= lo && value <= hi, arg, "fora da faixa");
    return (int)value;
}

static void run_axes(lua_State *L, int op, const rdk_lua_axes_t *axes)
{
    checkpoint(L);
    runtime_t *rt = context(L);
    if (rt->angle_motors) {
        rt->angle_motors = 0;
        rdk_execution_stop();
    }
    // The motor coordinator can still have a sample from before the stop.
    const int64_t deadline = esp_timer_get_time() + 100000;
    while (!rdk_execution_idle() && esp_timer_get_time() < deadline) {
        checkpoint(L);
        vTaskDelay(1);
    }
    checkpoint(L);
    if (!rdk_execution_begin(op, axes)) luaL_error(L, "Controle de motores ocupado");
    char error[112];
    for (;;) {
        checkpoint(L);
        const int result = rdk_execution_result(error, sizeof(error));
        if (result > 0) {
            for (unsigned i = 0; i < RDK_LUA_AXES; ++i) {
                if (axes->modes[i] > 0 && axes->stops[i] != RDK_STOP_COAST)
                    rt->angle_motors |= 1u << i;
            }
            return;
        }
        if (result < 0) luaL_error(L, "%s", error);
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}

static int set_angle(lua_State *L)
{
    const unsigned motor = integer(L, 1, 1, 4) - 1;
    const float target = number(L, 2, -36000, 36000);
    checkpoint(L);
    const char *reply = rdk_execution_set_angle(motor, target, true);
    if (strcmp(reply, "OK")) return luaL_error(L, "Falha ao definir ângulo: %s", reply);
    context(L)->angle_motors |= 1u << motor;
    return 0;
}

static int disable_position(lua_State *L)
{
    const unsigned motor = integer(L, 1, 1, 4) - 1;
    checkpoint(L);
    runtime_t *rt = context(L);
    if (rt->angle_motors & (1u << motor)) {
        const char *reply = rdk_execution_set_angle(motor, 0, false);
        if (strcmp(reply, "OK")) return luaL_error(L, "Falha ao desabilitar posição: %s", reply);
        rt->angle_motors &= ~(1u << motor);
    }
    return 0;
}

static int configure(lua_State *L)
{
    runtime_t *rt = context(L);
    rt->track = number(L, 1, 0, 200);
    for (int i = 0; i < 4; ++i) {
        const float diameter = number(L, i + 2, -20, 20);
        luaL_argcheck(L, !diameter || fabsf(diameter) >= .5f, i + 2, "diâmetro inválido");
        rt->wheel[i] = diameter;
    }
    return 0;
}

static rdk_stop_t stop_mode(lua_State *L, int arg)
{
    static const char *const options[] = {"livre", "freio", "reter", NULL};
    return (rdk_stop_t)luaL_checkoption(L, arg, "livre", options);
}

static int drive(lua_State *L, bool turn)
{
    const runtime_t *rt = context(L);
    float distance = number(L, 1, turn ? -360 : -150, turn ? 360 : 150);
    const float rpm = lua_isnoneornil(L, 2) ? 80 : number(L, 2, 30, 750);
    const rdk_stop_t stop = stop_mode(L, 3);
    if (turn) {
        if (rt->track < 1) return luaL_error(L, "Configure a distância entre as rodas");
        distance *= (float)M_PI * rt->track / 360;
    }
    if (!distance) return 0;
    rdk_lua_axes_t axes = {.modes = {-1, -1, -1, -1}};
    float smallest = 20;
    bool left = false, right = false;
    for (int i = 0; i < 4; ++i) {
        const float wheel = rt->wheel[i];
        if (!wheel) continue;
        left |= wheel > 0;
        right |= wheel < 0;
        smallest = fminf(smallest, fabsf(wheel));
    }
    if (!left || !right) return luaL_error(L, "Configure as rodas dos dois lados");
    for (int i = 0; i < 4; ++i) {
        const float wheel = rt->wheel[i];
        if (!wheel) continue;
        const float diameter = fabsf(wheel);
        axes.modes[i] = MODE_ANGLE;
        axes.targets[i] = distance * (turn && wheel < 0 ? -360 : 360) / ((float)M_PI * diameter);
        axes.durations[i] = rpm * smallest / diameter;
        axes.stops[i] = stop;
    }
    run_axes(L, RDK_LUA_DRIVE, &axes);
    return 0;
}

static int advance(lua_State *L) { return drive(L, false); }
static int turn(lua_State *L) { return drive(L, true); }

static void motor_entry(lua_State *L, rdk_lua_axes_t *axes, int motor, int mode, int value)
{
    double target, seconds = 0;
    switch (mode) {
    case MODE_RPM:
        target = number(L, value, -750, 750);
        luaL_argcheck(L, fabs(target) >= 50, value, "RPM mínimo de 50 em módulo");
        seconds = number(L, value + 1, .1, 10);
        break;
    case MODE_PWM:
        target = integer(L, value, -100, 100);
        seconds = number(L, value + 1, .1, 10);
        break;
    case 5: {  // Distância individual em centímetros.
        const float wheel = fabsf(context(L)->wheel[motor]);
        target = number(L, value, -150, 150) * 360 / (M_PI * (wheel ? wheel : 2.2));
        mode = MODE_RELATIVE;
        break;
    }
    default:
        target = number(L, value, -36000, 36000);
    }
    axes->modes[motor] = mode;
    axes->targets[motor] = target;
    axes->durations[motor] = seconds;
    axes->stops[motor] = stop_mode(L, value + 1 + (mode == MODE_RPM || mode == MODE_PWM));
}

static int single_motor(lua_State *L)
{
    const int mode = (int)lua_tointeger(L, lua_upvalueindex(1));
    rdk_lua_axes_t axes = {.modes = {-1, -1, -1, -1}};
    motor_entry(L, &axes, integer(L, 1, 1, 4) - 1, mode, 2);
    run_axes(L, RDK_LUA_JOB, &axes);
    return 0;
}

static int batch(lua_State *L)
{
    static const char *const names[] = {"rpm", "angulo", "pwm", "incremento", "cm", NULL};
    luaL_checktype(L, 1, LUA_TTABLE);
    rdk_lua_axes_t axes = {.modes = {-1, -1, -1, -1}};
    bool used = false;
    for (int i = 0; i < 4; ++i) {
        if (lua_rawgeti(L, 1, i + 1) != LUA_TNIL) {
            if (!lua_istable(L, -1)) return luaL_error(L, "Lote inválido no motor %d", i + 1);
            for (int j = 1; j <= 4; ++j) lua_rawgeti(L, -j, j);
            const int value = lua_gettop(L) - 2;
            const int mode = luaL_checkoption(L, value - 1, NULL, names) + 1;
            motor_entry(L, &axes, i, mode, value);
            used = true;
            lua_pop(L, 4);
        }
        lua_pop(L, 1);
    }
    if (used) run_axes(L, RDK_LUA_JOB, &axes);
    return 0;
}

static int wait_seconds(lua_State *L)
{
    const int64_t end = esp_timer_get_time() + (int64_t)(number(L, 1, 0, 60) * 1000000);
    while (esp_timer_get_time() < end) {
        checkpoint(L);
        vTaskDelay(pdMS_TO_TICKS(10));
    }
    return 0;
}

static int light(lua_State *L)
{
    checkpoint(L);
    const uint8_t rgb[] = {integer(L, 1, 0, 255), integer(L, 2, 0, 255), integer(L, 3, 0, 255)};
    if (!board_set_rgb(rgb)) return luaL_error(L, "Falha na luz RGB");
    return 0;
}

static int encoder(lua_State *L)
{
    float degrees, rpm;
    int64_t counts;
    rdk_encoder_read(integer(L, 1, 1, 4) - 1, &degrees, &rpm, &counts);
    lua_pushnumber(L, degrees);
    lua_pushnumber(L, rpm);
    lua_pushinteger(L, counts);
    return 3;
}

static int progress(lua_State *L)
{
    const int block = integer(L, 1, 1, TRACE_LIMIT);
    const int index = atomic_load(&trace_count);
    if (index < TRACE_LIMIT) {
        trace[index] = block;
        atomic_store(&trace_count, index + 1);
    }
    return 0;
}

static int prepare_and_run(lua_State *L)
{
    const luaL_Reg libs[] = {{"_G", luaopen_base}, {"table", luaopen_table},
        {"string", luaopen_string}, {"math", luaopen_math}, {"utf8", luaopen_utf8}, {NULL, NULL}};
    for (const luaL_Reg *lib = libs; lib->name; ++lib) {
        luaL_requiref(L, lib->name, lib->func, 1);
        lua_pop(L, 1);
    }
    const char *const unavailable[] = {"dofile", "loadfile", "load", "pcall", "xpcall",
        "print", "warn", "getmetatable", "setmetatable", "collectgarbage"};
    for (size_t i = 0; i < sizeof(unavailable) / sizeof(unavailable[0]); ++i) {
        lua_pushnil(L);
        lua_setglobal(L, unavailable[i]);
    }
    const luaL_Reg robot[] = {{"configurar", configure}, {"avancar", advance}, {"girar", turn},
        {"esperar", wait_seconds}, {"luz", light}, {"encoder", encoder}, {"marcar", progress},
        {"lote", batch}, {"definir_angulo", set_angle},
        {"desabilitar_posicao", disable_position}, {NULL, NULL}};
    luaL_newlib(L, robot);
    const char *const motors[] = {"motor_rpm", "motor_angulo", "motor_pwm", "motor_incremento", "motor_cm"};
    for (int i = 0; i < 5; ++i) {
        lua_pushinteger(L, i + 1);
        lua_pushcclosure(L, single_motor, 1);
        lua_setfield(L, -2, motors[i]);
    }
    lua_setglobal(L, "robo");
    if (luaL_loadbufferx(L, script.source, source_size, "=programa", "t") != LUA_OK)
        return lua_error(L);
    lua_sethook(L, instruction_hook, LUA_MASKCOUNT, 1000);
    checkpoint(L);
    lua_call(L, 0, 0);
    return 0;
}

static void lua_worker(void *arg)
{
    (void)arg;
    for (;;) {
        ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
        runtime_t rt = {.deadline = esp_timer_get_time() + INT64_C(180000000)};
        lua_State *L = lua_newstate(allocate, &rt);
        bool ok = false;
        if (L) {
            lua_pushcfunction(L, prepare_and_run);
            ok = lua_pcall(L, 0, 0, 0) == LUA_OK;
            if (!ok) {
                const char *message = lua_type(L, -1) == LUA_TSTRING ? lua_tostring(L, -1) : NULL;
                snprintf(failure, sizeof(failure), "%s", message ? message : "Erro no programa Lua");
            }
            lua_close(L);
        } else {
            snprintf(failure, sizeof(failure), "Memória indisponível para Lua");
        }
        rdk_execution_stop();
        atomic_store(&last_peak, rt.peak);
        atomic_store(&state, atomic_load(&stopped) ? STOPPED : ok ? DONE : FAILED);
    }
}

esp_err_t rdk_lua_init(void)
{
    storage_ready = nvs_flash_init_partition("lua") == ESP_OK &&
                    nvs_open_from_partition("lua", "scripts", NVS_READWRITE, &store) == ESP_OK;
    return xTaskCreatePinnedToCore(lua_worker, "lua_vm", 10240, NULL, 3, &vm_task, 0) == pdPASS
        ? ESP_OK : ESP_ERR_NO_MEM;
}

static int hex_value(char digit)
{
    if (digit >= '0' && digit <= '9') return digit - '0';
    if (digit >= 'a' && digit <= 'f') return digit - 'a' + 10;
    return -1;
}

static bool decode_hex(const char *input, char *bytes, size_t count)
{
    for (size_t i = 0; i < count; ++i) {
        const int hi = hex_value(input[i * 2]), lo = hex_value(input[i * 2 + 1]);
        if (hi < 0 || lo < 0 || !(hi || lo)) return false;
        bytes[i] = (char)(hi * 16 + lo);
    }
    return true;
}

static void append_hex(char *out, size_t len, const char *input, size_t count)
{
    static const char digits[] = "0123456789abcdef";
    if (count * 2 + 1 > len) return;
    for (size_t i = 0; i < count; ++i) {
        const uint8_t byte = input[i];
        out[2 * i] = digits[byte / 16];
        out[2 * i + 1] = digits[byte % 16];
    }
    out[2 * count] = 0;
}

static bool read_slot(unsigned slot, script_t *data, unsigned *size)
{
    char key[8];
    snprintf(key, sizeof(key), "lua%u", slot);
    size_t bytes = sizeof(*data);
    if (nvs_get_blob(store, key, data, &bytes) != ESP_OK ||
        bytes <= offsetof(script_t, source) + 1 ||
        !memchr(data->name, 0, sizeof(data->name)) || ((char *)data)[bytes - 1])
        return false;
    *size = bytes - offsetof(script_t, source) - 1;
    return true;
}

static const char *start(unsigned id, bool network)
{
    if (!rdk_execution_idle()) return "ERR BUSY";
    run_id = id;
    atomic_store(&trace_count, 0);
    atomic_store(&network_run, network);
    atomic_store(&stopped, false);
    atomic_store(&state, RUNNING);
    xTaskNotifyGive(vm_task);
    return "OK";
}

const char *rdk_lua_command(const char *command, char *out, size_t len, bool network)
{
    unsigned id, value;
    int end = 0;
    const int current = atomic_load(&state);
    if (!strcmp(command, "INFO")) {
        snprintf(out, len, "LUA,1,%d,%d,%d,%d", SLOT_COUNT, SOURCE_LIMIT, LUA_HEAP_LIMIT, storage_ready);
        return out;
    }
    if (!strcmp(command, "HEAP")) {
        snprintf(out, len, "LHEAP,%d", atomic_load(&last_peak));
        return out;
    }
    if (sscanf(command, "POLL %u%n", &id, &end) == 1 && end && !command[end] && id == run_id) {
        snprintf(out, len, "LR,%s,%d", states[current], atomic_load(&trace_count));
        return out;
    }
    if (sscanf(command, "TRACE %u %u%n", &id, &value, &end) == 2 && end && !command[end] && id == run_id) {
        const unsigned count = atomic_load(&trace_count);
        if (value > count) return "ERR TRACE";
        int used = snprintf(out, len, "MARKS,%u", value);
        for (unsigned i = value; i < count && i < value + 32; ++i)
            used += snprintf(out + used, len - used, ",%u", (unsigned)trace[i]);
        return out;
    }
    if (sscanf(command, "FAIL %u%n", &id, &end) == 1 && end && !command[end] && id == run_id) {
        if (current != FAILED) return "ERR STATE";
        snprintf(out, len, "FAIL,%s", failure);
        return out;
    }
    if (sscanf(command, "STOP %u%n", &id, &end) == 1 && end && !command[end] && id == run_id) {
        rdk_lua_cancel();
        return "OK";
    }
    if (sscanf(command, "RUN %u%n", &id, &end) == 1 && end && !command[end] && id == run_id && id)
        return "OK";
    if (current == RUNNING) return "ERR BUSY";
    if (sscanf(command, "BEGIN %u %u%n", &id, &value, &end) == 2 && end && !command[end] &&
        id > 0 && id <= 16777215 && value > 0 && value <= SOURCE_LIMIT) {
        if (upload_id != id || source_size != value) {
            upload_id = id;
            source_size = value;
            received = 0;
            script.source[value] = 0;
        }
        return "OK";
    }
    if (sscanf(command, "PUT %u %u %n", &id, &value, &end) == 2 && end && id && id == upload_id) {
        const size_t hex = strlen(command + end);
        const size_t size = hex / 2;
        char bytes[CHUNK];
        if (!size || hex % 2 || size > CHUNK || value > received ||
            size > source_size - value || !decode_hex(command + end, bytes, size))
            return "ERR CHUNK";
        if (value < received)
            return size <= received - value && !memcmp(script.source + value, bytes, size)
                ? "OK" : "ERR OFFSET";
        memcpy(script.source + value, bytes, size);
        received += size;
        return "OK";
    }
    if (sscanf(command, "RUN %u%n", &id, &end) == 1 && end && !command[end] &&
        id && id == upload_id && received == source_size)
        return start(id, network);
    if (sscanf(command, "GET %u %u%n", &id, &value, &end) == 2 && end && !command[end] &&
        id && id == upload_id && received == source_size && value <= source_size) {
        const unsigned remaining = source_size - value;
        const int used = snprintf(out, len, "DATA,%u,", value);
        append_hex(out + used, len - used, script.source + value, remaining > CHUNK ? CHUNK : remaining);
        return out;
    }

    if (!storage_ready) return "ERR STORAGE";
    unsigned slot;
    if (sscanf(command, "SAVE %u %u %n", &id, &slot, &end) == 2 && end &&
        slot >= 1 && slot <= SLOT_COUNT && id && id == upload_id && received == source_size) {
        const size_t hex = strlen(command + end);
        if (!hex || hex % 2 || hex > 2 * NAME_LIMIT || !decode_hex(command + end, script.name, hex / 2))
            return "ERR NAME";
        script.name[hex / 2] = 0;
        char key[8];
        snprintf(key, sizeof(key), "lua%u", slot);
        const size_t bytes = offsetof(script_t, source) + source_size + 1;
        return nvs_set_blob(store, key, &script, bytes) == ESP_OK && nvs_commit(store) == ESP_OK
            ? "OK" : "ERR STORAGE";
    }
    if (sscanf(command, "READ %u %u%n", &id, &slot, &end) == 2 && end && !command[end] &&
        id > 0 && id <= 16777215 && slot >= 1 && slot <= SLOT_COUNT) {
        upload_id = 0;
        if (!read_slot(slot, &script, &source_size)) return "ERR EMPTY";
        upload_id = id;
        received = source_size;
        snprintf(out, len, "SIZE,%u", source_size);
        return out;
    }
    if (sscanf(command, "NAME %u%n", &slot, &end) == 1 && end && !command[end] &&
        slot >= 1 && slot <= SLOT_COUNT) {
        script_t *record = malloc(sizeof(*record));
        if (!record) return "ERR MEMORY";
        unsigned size;
        const bool found = read_slot(slot, record, &size);
        snprintf(out, len, "NAME,");
        if (found) append_hex(out + 5, len - 5, record->name, strlen(record->name));
        free(record);
        return out;
    }
    if (sscanf(command, "DELETE %u%n", &slot, &end) == 1 && end && !command[end] &&
        slot >= 1 && slot <= SLOT_COUNT) {
        char key[8];
        snprintf(key, sizeof(key), "lua%u", slot);
        const esp_err_t result = nvs_erase_key(store, key);
        return (result == ESP_OK || result == ESP_ERR_NVS_NOT_FOUND) && nvs_commit(store) == ESP_OK
            ? "OK" : "ERR STORAGE";
    }
    return "ERR LUA";
}
