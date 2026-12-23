#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "board.h"

#define TUNING_POLARITY_MASK ((1 << MOTOR_COUNT) - 1)

typedef struct {
    float kp, ki, kd;
} pid_gains_t;

typedef struct {
    int counts_per_rev;
    float cutoff_hz;
    int pwm_limit;
    int encoder_invert;
    pid_gains_t speed, position;
    int motor_invert;
    int dead_zone[MOTOR_COUNT];
    float position_integral_window;
} tuning_config_t;

static inline int tuning_sign(int invert_mask, unsigned motor)
{
    return (invert_mask & (1 << motor)) ? -1 : 1;
}

typedef struct {
    float integral;
    float previous;
    bool initialized;
} pid_state_t;

typedef struct {
    float static_pwm[2], pwm_per_rpm[2], pwm_per_rpm_s;
} motor_model_t;

typedef struct {
    float degrees, rpm;
} position_reference_t;

bool tuning_config_valid(const tuning_config_t *config);
bool tuning_gains_valid(const pid_gains_t *gains);
bool tuning_model_valid(const motor_model_t *model);
float tuning_feedforward(const motor_model_t *model, float rpm, float rpm_s);
float tuning_observe_rpm(position_reference_t *state, const motor_model_t *model,
                         float degrees, float encoder_rpm, float pwm, float dt);
float tuning_filter(float previous, float input, float cutoff_hz, float dt);
float tuning_pid(pid_state_t *state, const pid_gains_t *gains, float target,
                 float measured, float dt, float limit, float integral_window, float feedforward);
float tuning_pid_damped(pid_state_t *state, const pid_gains_t *gains, float error,
                        float measurement_rate, float dt, float limit, float integral_window,
                        float feedforward);

float tuning_travel_rpm(float error_deg, float rpm_limit, float scale, float tolerance_deg);

#define TUNING_POSITION_MAX_RPM 150.0f

float tuning_speed_reference(float rpm, float target_rpm, float remaining_s, float dt);
void tuning_position_reference(position_reference_t *ref, float target_deg, float dt);
