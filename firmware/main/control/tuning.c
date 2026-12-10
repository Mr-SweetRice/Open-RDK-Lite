#include "tuning.h"

#include <math.h>

static bool in_range(float value, float min, float max)
{
    return isfinite(value) && value >= min && value <= max;
}

bool tuning_gains_valid(const pid_gains_t *gains)
{
    return in_range(gains->kp, 0, 10000) && in_range(gains->ki, 0, 10000) &&
           in_range(gains->kd, 0, 10000);
}

bool tuning_config_valid(const tuning_config_t *config)
{
    for (unsigned i = 0; i < MOTOR_COUNT; ++i) {
        if (config->dead_zone[i] < 0 || config->dead_zone[i] > 100) return false;
    }
    return config->counts_per_rev >= 0 && config->counts_per_rev <= 1000000 &&
           in_range(config->cutoff_hz, 0.1f, 30) &&
           config->pwm_limit >= 1 && config->pwm_limit <= 100 &&
           config->encoder_invert >= 0 && config->encoder_invert <= TUNING_POLARITY_MASK &&
           config->motor_invert >= 0 && config->motor_invert <= TUNING_POLARITY_MASK &&
           in_range(config->position_integral_window, 0, 36000) &&
           tuning_gains_valid(&config->speed) && tuning_gains_valid(&config->position);
}

float tuning_filter(float previous, float input, float cutoff_hz, float dt)
{
    const float alpha = -expm1f(-6.283185307f * cutoff_hz * dt);
    return previous + alpha * (input - previous);
}

static float clamp(float value, float limit)
{
    return fmaxf(-limit, fminf(limit, value));
}

float tuning_pid(pid_state_t *state, const pid_gains_t *gains, float target,
                 float measured, float dt, float limit, float integral_window)
{
    const float measurement_rate = state->initialized ? (measured - state->previous) / dt : 0;
    state->previous = measured;
    state->initialized = true;
    return tuning_pid_damped(state, gains, target - measured, measurement_rate, dt, limit,
                             integral_window);
}

float tuning_pid_damped(pid_state_t *state, const pid_gains_t *gains, float error,
                        float measurement_rate, float dt, float limit, float integral_window)
{
    const float pd = gains->kp * error - gains->kd * measurement_rate;
    const float integral = clamp(state->integral + gains->ki * error * dt, limit);
    const float candidate = pd + integral;
    if (gains->ki == 0 || (integral_window > 0 && fabsf(error) >= integral_window)) {
        state->integral = 0;
    } else if ((candidate <= limit || error < 0) && (candidate >= -limit || error > 0)) {
        state->integral = integral;
    }
    return clamp(pd + state->integral, limit);
}

float tuning_travel_rpm(float error_deg, float rpm_limit, float scale, float tolerance_deg)
{
    const float remaining = fabsf(error_deg) - tolerance_deg;
    if (remaining <= 0 || scale <= 0) return 0;
    // Decelerate towards the encoder endpoint (1 RPM = 6 degrees/second).
    const float deceleration_deg_s2 = 1350;
    const float approach = sqrtf(2 * deceleration_deg_s2 * remaining) / 6;
    const float rpm = fminf(rpm_limit * scale, fmaxf(12, approach));
    return copysignf(rpm, error_deg);
}
