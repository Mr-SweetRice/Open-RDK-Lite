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

bool tuning_model_valid(const motor_model_t *model)
{
    return in_range(model->static_pwm[0], 0, 95) && in_range(model->static_pwm[1], 0, 95) &&
           in_range(model->pwm_per_rpm[0], 0, 2) && in_range(model->pwm_per_rpm[1], 0, 2) &&
           (model->pwm_per_rpm_s == 0 || in_range(model->pwm_per_rpm_s, 0.001f, 1));
}

float tuning_feedforward(const motor_model_t *model, float rpm, float rpm_s)
{
    if (model->pwm_per_rpm_s == 0) return 0;
    const unsigned direction = rpm < 0;
    return model->static_pwm[direction] * clamp(rpm / 20, 1) + model->pwm_per_rpm[direction] * rpm +
           clamp(model->pwm_per_rpm_s * rpm_s, 30);
}

float tuning_observe_rpm(position_reference_t *state, const motor_model_t *model,
                         float degrees, float encoder_rpm, float pwm, float dt)
{
    if (model->pwm_per_rpm_s == 0 || dt <= 0 || dt > 0.02f) {
        *state = (position_reference_t){degrees, encoder_rpm};
        return encoder_rpm;
    }
    const float old_rpm = state->rpm;
    const float direction = fabsf(old_rpm) >= 3 ? old_rpm : pwm;
    const float friction = copysignf(model->static_pwm[direction < 0], direction);
    const float drive = pwm - clamp(friction, fabsf(old_rpm) < 3 ? fabsf(pwm) : 100);
    const float acceleration = (drive - model->pwm_per_rpm[direction < 0] * old_rpm) / model->pwm_per_rpm_s;
    // With the bridge off, predict coasting from the last estimate and correct from the encoder.
    if (pwm != 0) state->rpm += clamp(acceleration, 2000) * dt;
    state->degrees += 3 * (old_rpm + state->rpm) * dt;
    const float error = degrees - state->degrees;
    const float gain = -expm1f(-50 * dt);
    state->degrees += gain * (2 - gain) * error;
    state->rpm += gain * gain * error / (6 * dt);
    // Keep the model from overriding the encoder after slip or a load change.
    state->rpm = encoder_rpm + clamp(state->rpm - encoder_rpm, 45);
    return state->rpm;
}

float tuning_pid(pid_state_t *state, const pid_gains_t *gains, float target,
                 float measured, float dt, float limit, float integral_window, float feedforward)
{
    const float measurement_rate = state->initialized ? (measured - state->previous) / dt : 0;
    state->previous = measured;
    state->initialized = true;
    return tuning_pid_damped(state, gains, target - measured, measurement_rate, dt, limit,
                             integral_window, feedforward);
}

float tuning_pid_damped(pid_state_t *state, const pid_gains_t *gains, float error,
                        float measurement_rate, float dt, float limit, float integral_window,
                        float feedforward)
{
    const float pd = feedforward + gains->kp * error - gains->kd * measurement_rate;
    const float integral = clamp(state->integral + gains->ki * error * dt, limit);
    const float candidate = pd + integral;
    if (gains->ki == 0 || (integral_window > 0 && fabsf(error) >= integral_window)) {
        state->integral = 0;
    } else if ((candidate <= limit || error < 0) && (candidate >= -limit || error > 0)) {
        state->integral = integral;
    }
    return clamp(pd + state->integral, limit);
}

static const float position_deceleration_deg_s2 = 1350;

static float approach_rpm(float remaining_deg)
{
    return sqrtf(2 * position_deceleration_deg_s2 * remaining_deg) / 6;
}

static float slew_rpm(float rpm, float goal, float acceleration, float deceleration, float dt)
{
    if (rpm * goal < 0) goal = 0;
    const float rate = fabsf(goal) > fabsf(rpm) ? acceleration : deceleration;
    return rpm + clamp(goal - rpm, rate * dt);
}

float tuning_speed_reference(float rpm, float target_rpm, float remaining_s, float dt)
{
    const float acceleration = 1200, deceleration = 1600;
    if (remaining_s >= 0) {
        target_rpm = clamp(target_rpm, deceleration * remaining_s);
    }
    return slew_rpm(rpm, target_rpm, acceleration, deceleration, dt);
}

void tuning_position_reference(position_reference_t *ref, float target_deg, float dt)
{
    const float error = target_deg - ref->degrees;
    if (fabsf(error) <= 0.001f) {
        *ref = (position_reference_t){.degrees = target_deg};
        return;
    }
    const float goal = copysignf(fminf(TUNING_POSITION_MAX_RPM, approach_rpm(fabsf(error))), error);
    const float rpm = slew_rpm(ref->rpm, goal, 240, position_deceleration_deg_s2 / 6, dt);
    // Trapezoidal integration of RPM converted to degrees per second.
    const float step = 3 * (ref->rpm + rpm) * dt;
    if (step * error > 0 && fabsf(step) >= fabsf(error)) {
        *ref = (position_reference_t){.degrees = target_deg};
    } else {
        ref->degrees += step;
        ref->rpm = rpm;
    }
}

float tuning_travel_rpm(float error_deg, float rpm_limit, float scale, float tolerance_deg)
{
    const float remaining = fabsf(error_deg) - tolerance_deg;
    if (remaining <= 0 || scale <= 0) return 0;
    // Decelerate towards the encoder endpoint (1 RPM = 6 degrees/second).
    const float approach = approach_rpm(remaining);
    const float rpm = fminf(rpm_limit * scale, fmaxf(12, approach));
    return copysignf(rpm, error_deg);
}
