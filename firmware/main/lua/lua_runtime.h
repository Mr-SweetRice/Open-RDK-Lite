#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"

enum { RDK_LUA_AXES = 4, RDK_LUA_JOB = 1, RDK_LUA_DRIVE = 5 };

typedef enum { RDK_STOP_COAST, RDK_STOP_BRAKE, RDK_STOP_HOLD } rdk_stop_t;

typedef struct {
    int modes[RDK_LUA_AXES];
    float targets[RDK_LUA_AXES], durations[RDK_LUA_AXES];
    rdk_stop_t stops[RDK_LUA_AXES];
} rdk_lua_axes_t;

esp_err_t rdk_lua_init(void);
bool rdk_lua_busy(void);
void rdk_lua_cancel(void);
void rdk_lua_network_lost(void);
const char *rdk_lua_command(const char *command, char *out, size_t len, bool network);

bool rdk_execution_idle(void);
bool rdk_execution_begin(int op, const rdk_lua_axes_t *axes);
const char *rdk_execution_set_angle(unsigned motor, float target, bool enabled);
void rdk_execution_keep_angles(void);
// Returns 0 while moving, 1 after completion, and -1 on failure.
int rdk_execution_result(char *error, size_t len);
void rdk_execution_stop(void);
void rdk_encoder_read(unsigned motor, float *degrees, float *rpm, int64_t *counts);
