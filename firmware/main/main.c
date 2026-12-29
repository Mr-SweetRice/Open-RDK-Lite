#include <inttypes.h>
#include <math.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "battery.h"
#include "board.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "lua_runtime.h"
#include "nvs.h"
#include "nvs_flash.h"
#include "protocol.h"
#include "serial_link.h"
#include "tuning.h"
#include "wifi_link.h"
#include "sdkconfig.h"

enum { ENCODER_PERIOD_MS = 2, IMU_PERIOD_MS = 50,
       M1_RPM_LIMIT = 750, M1_RPM_CRUISE_LIMIT = 725, ENCODER_WINDOW_MAX_MS = 12 };
_Static_assert((configTICK_RATE_HZ * ENCODER_PERIOD_MS) % 1000 == 0,
               "The encoder task requires a 1 ms or 2 ms FreeRTOS tick");
static const int64_t link_timeout_us = 1500000;
static const int64_t tune_timeout_us = 500000;

typedef enum { IDLE, SPEED, POSITION, RAW, DRIVE, AXES, BRAKE } mode_tune_t;

typedef struct {
    int64_t count[MOTOR_COUNT], encoder[MOTOR_COUNT];
    float rpm[MOTOR_COUNT], degrees[MOTOR_COUNT];
    float m1_guard_rpm;
    int control_ms;
} encoder_frame_t;

typedef struct {
    uint32_t enabled, window_ms;
    float cutoff_hz;
    pid_gains_t speed, position;
} m1_profile_t;

typedef struct {
    int64_t count[MOTOR_COUNT], encoder[MOTOR_COUNT];
    int power[MOTOR_COUNT];
    float rpm[MOTOR_COUNT], degrees[MOTOR_COUNT];
    float m1_guard_rpm;
    int64_t time_us;
    uint32_t control_cycles, max_interval_us, max_work_us, over_budget_cycles;
    int control_ms;
    mode_tune_t mode;
    unsigned motor;
    float target;
    mode_tune_t axis_mode[MOTOR_COUNT];
    float axis_target[MOTOR_COUNT];
    bool axis_holding[MOTOR_COUNT];
} motor_sample_t;

typedef enum { DRIVE_RUNNING, DRIVE_DONE, DRIVE_ABORTED, DRIVE_STALLED, DRIVE_LIMIT } drive_status_t;

typedef struct {
    int id, motor[2], ticks[2], pwm[2];
    drive_status_t status;
} drive_job_t;

typedef struct {
    mode_tune_t mode;
    float target, rpm_limit;
    int64_t speed_end_us;
    uint32_t generation;
    uint32_t group;
    bool track_position;
} axis_command_t;

typedef struct {
    mode_tune_t mode;
    unsigned motor;
    float target;
    int raw[MOTOR_COUNT];
    axis_command_t axes[MOTOR_COUNT];
    drive_job_t drive;
    uint32_t zero[MOTOR_COUNT];
    uint32_t generation;
    uint32_t next_group;
    int64_t deadline;
} motion_state_t;

static QueueHandle_t motor_samples;
static QueueHandle_t encoder_frames;
static QueueHandle_t imu_samples;
static portMUX_TYPE motion_lock = portMUX_INITIALIZER_UNLOCKED;
static motion_state_t motion;
static int64_t drive_counts[MOTOR_COUNT];
static tuning_config_t config = {
    .counts_per_rev = CONFIG_RDK_M1_COUNTS_PER_REV,
    .cutoff_hz = 8,
    .pwm_limit = 35,
    .speed = {.kp = 0.4f, .ki = 0.8f},
    .position = {.kp = 0.4f},
};
static nvs_handle_t tuning_store;
static bool storage_ready;
static m1_profile_t m1_profile;
static motor_model_t motor_models[MOTOR_COUNT];
static int control_period_ms = ENCODER_PERIOD_MS;

static bool valid_control_rate(int hz)
{
    return hz == 100 || hz == 125 || hz == 250 || hz == 500;
}

static bool valid_m1_profile(const m1_profile_t *profile)
{
    return profile->enabled <= 1 &&
           profile->window_ms >= ENCODER_PERIOD_MS && profile->window_ms <= ENCODER_WINDOW_MAX_MS &&
           profile->window_ms % ENCODER_PERIOD_MS == 0 &&
           profile->cutoff_hz >= 0.1f && profile->cutoff_hz <= 30 &&
           tuning_gains_valid(&profile->speed) && tuning_gains_valid(&profile->position);
}

static void load_config(void)
{
    storage_ready = nvs_flash_init() == ESP_OK &&
                    nvs_open("rdk_tune", NVS_READWRITE, &tuning_store) == ESP_OK;
    if (!storage_ready) {
        return;
    }
    uint16_t hz;
    if (nvs_get_u16(tuning_store, "motor_hz", &hz) == ESP_OK && valid_control_rate(hz))
        control_period_ms = 1000 / hz;
    m1_profile_t saved_m1;
    size_t profile_len = sizeof(saved_m1);
    if (nvs_get_blob(tuning_store, "pid_m1", &saved_m1, &profile_len) == ESP_OK &&
        profile_len == sizeof(saved_m1) && valid_m1_profile(&saved_m1))
        m1_profile = saved_m1;
    motor_model_t saved_models[MOTOR_COUNT];
    size_t models_len = sizeof(saved_models);
    if (nvs_get_blob(tuning_store, "motor_model1", saved_models, &models_len) == ESP_OK &&
        models_len == sizeof(saved_models)) {
        for (unsigned i = 0; i < MOTOR_COUNT; ++i)
            if (tuning_model_valid(&saved_models[i])) motor_models[i] = saved_models[i];
    }
    tuning_config_t saved = {0};
    size_t len = sizeof(saved);
    if (nvs_get_blob(tuning_store, "config4", &saved, &len) == ESP_OK &&
        len == sizeof(saved) && tuning_config_valid(&saved)) {
        config = saved;
        return;
    }
    saved = (tuning_config_t){0};
    len = offsetof(tuning_config_t, position_integral_window);
    if (nvs_get_blob(tuning_store, "config3", &saved, &len) == ESP_OK &&
        len == offsetof(tuning_config_t, position_integral_window) && tuning_config_valid(&saved)) {
        config = saved;
        return;
    }
    saved = (tuning_config_t){0};
    len = offsetof(tuning_config_t, dead_zone);
    if (nvs_get_blob(tuning_store, "config2", &saved, &len) == ESP_OK &&
        len == offsetof(tuning_config_t, dead_zone) && tuning_config_valid(&saved)) {
        config = saved;
        return;
    }
    // config1 stored a shared sign in the encoder field and had no motor mask.
    saved = (tuning_config_t){0};
    const size_t legacy_size = offsetof(tuning_config_t, motor_invert);
    len = legacy_size;
    if (nvs_get_blob(tuning_store, "config1", &saved, &len) == ESP_OK &&
        len == legacy_size && (saved.encoder_invert == -1 || saved.encoder_invert == 1)) {
        saved.encoder_invert = saved.encoder_invert == -1 ? TUNING_POLARITY_MASK : 0;
        if (tuning_config_valid(&saved)) {
            config = saved;
        }
    }
}

// Only a fresh command can rearm after the deadline. Polling never resumes motion.
static void expire_motion(int64_t now)
{
    if (motion.mode != IDLE && now >= motion.deadline) {
        if (motion.mode == DRIVE) motion.drive.status = DRIVE_ABORTED;
        motion.mode = IDLE;
        ++motion.generation;
    }
}

static void update_raw(const int *power)
{
    portENTER_CRITICAL(&motion_lock);
    const int64_t now = esp_timer_get_time();
    expire_motion(now);
    if (power) {
        if (motion.mode == DRIVE) motion.drive.status = DRIVE_ABORTED;
        motion.mode = IDLE;
        for (unsigned i = 0; i < MOTOR_COUNT; ++i) {
            if (power[i] != 0) {
                motion.mode = RAW;
            }
            motion.raw[i] = power[i];
        }
        ++motion.generation;
    }
    if (motion.mode == RAW) {
        motion.deadline = now + link_timeout_us;
    }
    portEXIT_CRITICAL(&motion_lock);
}

typedef struct {
    int64_t origin[2], previous[2], changed[2];
    int64_t started, settling;
    bool reached[2];
} drive_control_t;

static drive_status_t drive_outputs(drive_control_t *control, const drive_job_t *job,
                                     const int64_t *counts, int64_t now, int *outputs)
{
    if (control->started == 0) {
        control->started = now;
        for (int i = 0; i < 2; ++i) {
            control->origin[i] = control->previous[i] = counts[job->motor[i]];
            control->changed[i] = now;
        }
    }
    if (now - control->started >= 20000000) return DRIVE_LIMIT;

    for (int i = 0; i < 2; ++i) {
        const int64_t actual = counts[job->motor[i]];
        if (actual != control->previous[i]) {
            control->changed[i] = now;
            control->previous[i] = actual;
        }
        const int64_t delta = actual - control->origin[i];
        const int64_t remaining = job->ticks[i] < 0 ? delta - job->ticks[i] : job->ticks[i] - delta;
        control->reached[i] = control->reached[i] || remaining <= 0;
        if (!control->reached[i]) {
            if (now - control->changed[i] > 900000) return DRIVE_STALLED;
            if (remaining > llabs(job->ticks[i]) + 8) return DRIVE_STALLED;
            outputs[job->motor[i]] = job->pwm[i];
        }
    }
    if (control->reached[0] && control->reached[1]) {
        if (!control->settling) control->settling = now;
        if (now - control->settling >= 120000 &&
            now - control->changed[0] >= 100000 && now - control->changed[1] >= 100000) {
            return DRIVE_DONE;
        }
    }
    return DRIVE_RUNNING;
}

typedef struct {
    const motion_state_t *request;
    const tuning_config_t *settings;
    const m1_profile_t *m1;
    const motor_model_t *models;
    motor_sample_t *sample;
    int drive_pwm[MOTOR_COUNT];
    float axis_goal[MOTOR_COUNT];
    int axis_direction[MOTOR_COUNT];
    float axis_rpm_scale[MOTOR_COUNT];
    float dt;
} motor_tick_t;

typedef struct {
    uint32_t group[MOTOR_COUNT];
    float origin[MOTOR_COUNT];
} axis_sync_t;

static void synchronize_axes(axis_sync_t *sync, motor_tick_t *tick)
{
    const motion_state_t *request = tick->request;
    for (unsigned motor = 0; motor < MOTOR_COUNT; ++motor) {
        const axis_command_t axis = request->axes[motor];
        if (sync->group[motor] != axis.group) {
            sync->group[motor] = axis.group;
            sync->origin[motor] = tick->sample->degrees[motor];
        }
        tick->axis_goal[motor] = axis.target;
        tick->axis_rpm_scale[motor] = 1;
    }
    for (unsigned motor = 0; motor < MOTOR_COUNT; ++motor) {
        const axis_command_t axis = request->axes[motor];
        const float distance = axis.target - sync->origin[motor];
        if (axis.mode != POSITION || !axis.group || fabsf(distance) <= 2) continue;
        float progress = 1, longest = 0;
        unsigned moving = 0;
        for (unsigned i = 0; i < MOTOR_COUNT; ++i) {
            const axis_command_t peer = request->axes[i];
            if (peer.mode != POSITION || peer.group != axis.group) continue;
            const float travel = peer.target - sync->origin[i];
            const float magnitude = fabsf(travel);
            if (magnitude <= 2) continue;
            ++moving;
            longest = fmaxf(longest, magnitude);
            const float measured = (tick->sample->degrees[i] - sync->origin[i]) / travel;
            progress = fminf(progress, measured);
        }
        if (moving < 2) continue;
        if (axis.rpm_limit > 0) {
            // Reduce only the leading wheel's speed. Final-angle corrections
            // still run even if the wheel has passed its target.
            const float remaining = axis.target - tick->sample->degrees[motor];
            if (remaining * distance > 0) {
                const float measured = (tick->sample->degrees[motor] - sync->origin[motor]) / distance;
                const float lead_deg = fmaxf(0, (measured - progress) * longest);
                tick->axis_rpm_scale[motor] = lead_deg < 100 ? 1 / (1 + lead_deg / 40) : 0;
            }
            continue;
        }
        const float lead = fminf(35, fmaxf(12, longest * 0.0125f));
        const float fraction = fminf(1, fmaxf(0, progress) + lead / longest);
        if (fraction < 1) {
            tick->axis_goal[motor] = sync->origin[motor] + distance * fraction;
            tick->axis_direction[motor] = distance > 0 ? 1 : -1;
        }
    }
}

typedef struct {
    unsigned motor;
    motor_tick_t *tick;
    TaskHandle_t coordinator;
} motor_task_context_t;

static float axis_position_tolerance(int cpr, bool rpm_position)
{
    // A loaded gearmotor can stop several encoder counts from the target.
    const float minimum = rpm_position ? 6 : 2;
    if (cpr <= 0) return minimum;
    // Targets may fall between encoder counts. Allow the half-count uncertainty
    // when deciding whether to keep correcting a settled angular move.
    return fmaxf(minimum + (rpm_position ? 0 : 180.0f / cpr), 720.0f / cpr);
}

static float brake_release_tolerance(int cpr)
{
    return axis_position_tolerance(cpr, true) + (cpr > 0 ? 720.0f / cpr : 1.5f);
}

static void motor_task(void *arg)
{
    const motor_task_context_t *context = arg;
    const unsigned motor = context->motor;
    pid_state_t pid = {0};
    uint32_t generation = 0, axis_generation = 0;
    float stopped_time = 0, travel_rpm = 0;
    position_reference_t position_ref = {0};
    position_reference_t observer = {0};
    int previous_direction = 0;
    bool braking = false, holding_target = false;
    while (true) {
        ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
        const motor_tick_t *tick = context->tick;
        const motion_state_t *request = tick->request;
        const tuning_config_t *settings = tick->settings;
        const motor_model_t *model = &tick->models[motor];
        const bool custom_m1 = motor == 0 && tick->m1->enabled;
        const pid_gains_t *speed_gains = custom_m1 ? &tick->m1->speed : &settings->speed;
        const pid_gains_t *position_gains = custom_m1 ? &tick->m1->position : &settings->position;
        motor_sample_t *sample = tick->sample;
        const axis_command_t axis = request->axes[motor];
        if (generation != request->generation ||
            (request->mode == AXES && axis_generation != axis.generation)) {
            generation = request->generation;
            axis_generation = axis.generation;
            pid = (pid_state_t){0};
            stopped_time = 0;
            travel_rpm = 0;
            position_ref = (position_reference_t){.degrees = sample->degrees[motor]};
            observer = (position_reference_t){sample->degrees[motor], sample->rpm[motor]};
            holding_target = false;
            previous_direction = 0;
        }

        mode_tune_t mode = request->mode;
        float target = request->target;
        int power = 0;
        if (mode == AXES) {
            mode = axis.mode;
            target = axis.target;
            if (mode == RAW) power = (int)axis.target;
        } else if (mode == RAW) {
            power = request->raw[motor];
        } else if (mode == DRIVE) {
            power = tick->drive_pwm[motor];
        } else if (request->motor != motor) {
            mode = IDLE;
        }

        const bool batch_position = mode == POSITION && request->mode == AXES && axis.group;
        const bool rpm_position = batch_position && axis.rpm_limit > 0;
        const bool m1_position = custom_m1 && mode == POSITION && !rpm_position;
        const int position_limit = settings->pwm_limit;
        bool brake = mode == BRAKE;
        bool modelled_motion = false;
        if (!rpm_position && !m1_position) holding_target = false;
        if ((mode == SPEED || mode == POSITION) && settings->counts_per_rev &&
            tick->dt > 0 && tick->dt <= 0.1f) {
            const float rpm = tuning_observe_rpm(&observer, model, sample->degrees[motor],
                                                  sample->rpm[motor], sample->power[motor], tick->dt);
            if (rpm_position) {
                const float error = target - sample->degrees[motor];
                const float tolerance = axis_position_tolerance(settings->counts_per_rev, true);
                const float rpm_limit = motor == 0 ? fminf(axis.rpm_limit, M1_RPM_CRUISE_LIMIT) :
                    axis.rpm_limit;
                const float requested = tuning_travel_rpm(
                    error, rpm_limit, tick->axis_rpm_scale[motor], tolerance);
                const float old_rpm = travel_rpm;
                if (requested * travel_rpm < 0) travel_rpm = 0;
                // Ramp up from rest without delaying deceleration near the target.
                const float acceleration_rpm_s = 240;
                travel_rpm = copysignf(fminf(fabsf(requested),
                                          fabsf(travel_rpm) + acceleration_rpm_s * tick->dt), requested);
                const float approaching_rpm = copysignf(1, error) * rpm;
                // Once captured, keep braking across small encoder shifts from
                // gear backlash while the wheels settle.
                if (holding_target)
                    holding_target = fabsf(error) <= brake_release_tolerance(settings->counts_per_rev);
                else
                    holding_target = fabsf(error) <= tolerance;
                brake = holding_target ||
                    (fabsf(error) < 12 && approaching_rpm > fmaxf(16, fabsf(travel_rpm) + 8)) ||
                    (fabsf(error) < 25 && approaching_rpm < -12);
                if (brake || travel_rpm == 0) {
                    pid = (pid_state_t){0};
                    travel_rpm = 0;
                } else {
                    const float feedforward = tuning_feedforward(model, travel_rpm,
                        (travel_rpm - old_rpm) / tick->dt);
                    modelled_motion = model->pwm_per_rpm_s > 0;
                    power = (int)lroundf(tuning_pid(&pid, speed_gains, travel_rpm, rpm,
                                                   tick->dt, (float)position_limit, 0, feedforward));
                    if (power * travel_rpm < 0) power = 0;
                }
            } else {
                const bool speed = mode == SPEED;
                const float actual = speed ? rpm : sample->degrees[motor];
                float goal = !speed && request->mode == AXES ? tick->axis_goal[motor] : target;
                float reference_rpm = 0, old_rpm = 0;
                if (speed) {
                    const float limit = motor == 0 ? M1_RPM_CRUISE_LIMIT : fabsf(target);
                    const float limited = copysignf(fminf(fabsf(target), limit), target);
                    const float remaining = request->mode == AXES && axis.speed_end_us ?
                        fmaxf(0, (axis.speed_end_us - sample->time_us) / 1000000.0f) : -1;
                    old_rpm = travel_rpm;
                    travel_rpm = tuning_speed_reference(travel_rpm, limited, remaining, tick->dt);
                    goal = travel_rpm;
                    reference_rpm = travel_rpm;
                } else if (!(request->mode == AXES && axis.track_position)) {
                    old_rpm = position_ref.rpm;
                    tuning_position_reference(&position_ref, goal, tick->dt);
                    goal = position_ref.degrees;
                    reference_rpm = position_ref.rpm;
                }
                const int direction = tick->axis_direction[motor];
                const float tolerance = axis_position_tolerance(settings->counts_per_rev, false);
                const bool final_position = !speed && !direction && goal == target;
                if (m1_position && final_position) {
                    const float holding_tolerance = fmaxf(1.5f, 720.0f / settings->counts_per_rev);
                    const float hysteresis = holding_tolerance + 360.0f / settings->counts_per_rev;
                    const float release_tolerance = batch_position ? fminf(hysteresis, tolerance) : hysteresis;
                    const float error = fabsf(goal - actual);
                    holding_target = holding_target ? error <= release_tolerance :
                        error <= holding_tolerance && fabsf(sample->rpm[motor]) <= 8;
                    brake = holding_target;
                } else if (batch_position && final_position) {
                    brake = fabsf(goal - actual) <= tolerance;
                } else {
                    holding_target = false;
                }
                if (brake || (direction && (goal - actual) * direction <= 0) ||
                    (batch_position && final_position && fabsf(goal - actual) <= tolerance)) {
                    pid = (pid_state_t){0};
                } else {
                    modelled_motion = model->pwm_per_rpm_s > 0 && (speed || fabsf(reference_rpm) >= 12);
                    const float feedforward = modelled_motion ? tuning_feedforward(model, reference_rpm,
                        (reference_rpm - old_rpm) / tick->dt) : 0;
                    // Static friction can hold the rotor despite applied PWM. Use the encoder
                    // directly for low-speed angle corrections so predicted motion cannot cancel them.
                    const float position_rpm = fabsf(reference_rpm) >= 12 && fabsf(sample->rpm[motor]) >= 5 ?
                        rpm : sample->rpm[motor];
                    const float output = speed ?
                        tuning_pid(&pid, speed_gains, goal, actual, tick->dt, (float)position_limit, 0, feedforward) :
                        tuning_pid_damped(&pid, position_gains, goal - actual,
                                          6 * (position_rpm - reference_rpm), tick->dt,
                                          (float)position_limit, settings->position_integral_window, feedforward);
                    power = (int)lroundf(output);
                    if (direction && power * direction < 0) power = 0;
                }
            }
        }
        // Keep cruise output proportional to the speed PID. Final encoder
        // corrections need dead-zone compensation to overcome static friction.
        const bool rpm_trim = rpm_position && fabsf(target - sample->degrees[motor]) < 16;
        if (power && !modelled_motion && mode != SPEED && (!rpm_position || rpm_trim)) {
            const int limit = mode == POSITION ? position_limit : mode == DRIVE ? 70 : 100;
            const int minimum = settings->dead_zone[motor] < limit ? settings->dead_zone[motor] : limit;
            const int magnitude = minimum + (abs(power) * (limit - minimum) + limit / 2) / limit;
            power = power < 0 ? -magnitude : magnitude;
        }
        const int power_direction = (power > 0) - (power < 0);
        if (batch_position && power_direction && fabsf(sample->rpm[motor]) < 8) {
            if (power_direction != previous_direction) stopped_time = 0;
            stopped_time = fminf(1, stopped_time + tick->dt);
            // Increase output only while the requested motion is stationary.
            const int boost = (int)(125 * fmaxf(0, stopped_time - 0.08f));
            int magnitude = abs(power) + boost;
            if (magnitude > position_limit) magnitude = position_limit;
            power = power_direction * magnitude;
        } else {
            stopped_time = 0;
        }
        previous_direction = power_direction;
        if (motor == 0 && mode != IDLE) {
            const float rpm = sample->m1_guard_rpm;
            const float speed = fabsf(rpm);
            if (speed >= M1_RPM_LIMIT) {
                // Enforce the limit for direct PWM and position moves as well.
                power = 0;
                brake = true;
                pid = (pid_state_t){0};
            } else if (power * rpm > 0) {
                const int limit = (int)lroundf(100 * fminf(1,
                    (M1_RPM_LIMIT - speed) / (M1_RPM_LIMIT - M1_RPM_CRUISE_LIMIT)));
                if (abs(power) > limit) power = power > 0 ? limit : -limit;
            }
        }
        if (sample->power[motor] * power < 0) power = 0;
        if (brake != braking || sample->power[motor] != power) {
            if (brake) board_brake_motor(motor);
            else board_set_motor(motor, tuning_sign(settings->motor_invert, motor) * power);
            braking = brake;
            sample->power[motor] = power;
        }
        sample->axis_mode[motor] = mode;
        sample->axis_target[motor] = target;
        sample->axis_holding[motor] = rpm_position && brake && holding_target;
        xTaskNotifyGive(context->coordinator);
    }
}

static void encoder_task(void *arg)
{
    (void)arg;
    enum { HISTORY = ENCODER_WINDOW_MAX_MS / ENCODER_PERIOD_MS + 1 };
    struct { int64_t time, count; } history[HISTORY] = {0};
    encoder_frame_t frame = {0};
    uint32_t last_count[MOTOR_COUNT] = {0}, zero_seen[MOTOR_COUNT] = {0};
    int64_t origin[MOTOR_COUNT] = {0};
    int scale[MOTOR_COUNT] = {0};
    int64_t last_us = esp_timer_get_time();
    unsigned history_index = 0, elapsed_ms = 0;
    TickType_t wake = xTaskGetTickCount();
    const TickType_t sample_ticks = pdMS_TO_TICKS(ENCODER_PERIOD_MS);

    for (;;) {
        const int64_t now = esp_timer_get_time();
        portENTER_CRITICAL(&motion_lock);
        const tuning_config_t settings = config;
        const m1_profile_t profile = m1_profile;
        uint32_t zeros[MOTOR_COUNT];
        memcpy(zeros, motion.zero, sizeof(zeros));
        const int next_period = control_period_ms;
        portEXIT_CRITICAL(&motion_lock);

        const float dt = (now - last_us) / 1000000.0f;
        last_us = now;
        for (unsigned motor = 0; motor < MOTOR_COUNT; ++motor) {
            const int direction = tuning_sign(settings.encoder_invert, motor);
            const int signed_scale = direction * settings.counts_per_rev;
            const uint32_t count = (uint32_t)board_encoder(motor);
            const int32_t delta = (int32_t)(count - last_count[motor]);
            last_count[motor] = count;
            frame.count[motor] += delta;
            frame.encoder[motor] = direction * frame.count[motor];
            if (zeros[motor] != zero_seen[motor]) {
                zero_seen[motor] = zeros[motor];
                origin[motor] = frame.count[motor];
            }
            if (scale[motor] != signed_scale) {
                frame.rpm[motor] = 0;
                if (motor == 0) frame.m1_guard_rpm = 0;
                scale[motor] = signed_scale;
            }
            if (!signed_scale) {
                frame.degrees[motor] = 0;
                continue;
            }
            frame.degrees[motor] = (float)(frame.count[motor] - origin[motor]) * 360.0f / signed_scale;
            if (dt <= 0) continue;
            float raw_rpm = delta * 60.0f / (signed_scale * dt);
            float cutoff = settings.cutoff_hz;
            if (motor == 0 && profile.enabled) {
                cutoff = profile.cutoff_hz;
                const unsigned steps = profile.window_ms / ENCODER_PERIOD_MS;
                const unsigned index = (history_index + HISTORY - steps) % HISTORY;
                if (history[index].time && now > history[index].time) {
                    const float seconds = (now - history[index].time) / 1000000.0f;
                    raw_rpm = (frame.count[0] - history[index].count) * 60.0f / (signed_scale * seconds);
                }
            }
            frame.rpm[motor] = tuning_filter(frame.rpm[motor], raw_rpm, cutoff, dt);
            if (motor == 0) frame.m1_guard_rpm = tuning_filter(frame.m1_guard_rpm, raw_rpm, 20, dt);
        }
        history[history_index].time = now;
        history[history_index].count = frame.count[0];
        history_index = (history_index + 1) % HISTORY;
        elapsed_ms += ENCODER_PERIOD_MS;
        if (frame.control_ms != next_period || elapsed_ms >= (unsigned)next_period) {
            elapsed_ms = 0;
            frame.control_ms = next_period;
            xQueueOverwrite(encoder_frames, &frame);
        }
        // Skip a missed measurement slot instead of manufacturing short intervals.
        const TickType_t tick = xTaskGetTickCount();
        if (tick - wake >= sample_ticks) wake = tick;
        xTaskDelayUntil(&wake, sample_ticks);
    }
}

static void control_task(void *arg)
{
    (void)arg;
    motor_sample_t sample = {0};
    motor_tick_t tick = {.sample = &sample};
    motor_task_context_t tasks[MOTOR_COUNT];
    TaskHandle_t workers[MOTOR_COUNT];
    static const char *const names[] = {"motor1", "motor2", "motor3", "motor4"};
    const TaskHandle_t coordinator = xTaskGetCurrentTaskHandle();
    for (unsigned motor = 0; motor < MOTOR_COUNT; ++motor) {
        tasks[motor] = (motor_task_context_t){motor, &tick, coordinator};
        ESP_ERROR_CHECK(xTaskCreatePinnedToCore(motor_task, names[motor], 3072, &tasks[motor],
                                               8, &workers[motor], 0) == pdPASS ? ESP_OK : ESP_ERR_NO_MEM);
    }
    board_enable_motors();
    drive_control_t drive = {0};
    axis_sync_t synchronization = {0};
    uint32_t generation = 0;
    int64_t last_us = esp_timer_get_time();

    while (true) {
        encoder_frame_t frame;
        xQueueReceive(encoder_frames, &frame, portMAX_DELAY);
        const int64_t now = esp_timer_get_time();
        portENTER_CRITICAL(&motion_lock);
        expire_motion(now);
        const motion_state_t request = motion;
        const tuning_config_t settings = config;
        const m1_profile_t profile = m1_profile;
        motor_model_t models[MOTOR_COUNT];
        memcpy(models, motor_models, sizeof(models));
        portEXIT_CRITICAL(&motion_lock);

        const uint32_t interval_us = (uint32_t)(now - last_us);
        const float dt = interval_us / 1000000.0f;
        last_us = now;
        if (sample.control_cycles && interval_us > sample.max_interval_us)
            sample.max_interval_us = interval_us;
        if (request.generation != generation) {
            generation = request.generation;
            drive = (drive_control_t){0};
            synchronization = (axis_sync_t){0};
        }
        sample.time_us = now;
        sample.control_ms = frame.control_ms;
        sample.mode = request.mode;
        sample.motor = request.motor;
        sample.target = request.target;
        memcpy(sample.count, frame.count, sizeof(sample.count));
        memcpy(sample.encoder, frame.encoder, sizeof(sample.encoder));
        memcpy(sample.degrees, frame.degrees, sizeof(sample.degrees));
        memcpy(sample.rpm, frame.rpm, sizeof(sample.rpm));
        sample.m1_guard_rpm = frame.m1_guard_rpm;
        tick = (motor_tick_t){.request = &request, .settings = &settings, .m1 = &profile, .models = models,
                              .sample = &sample, .dt = dt};
        if (request.mode == AXES) synchronize_axes(&synchronization, &tick);
        const drive_status_t result = request.mode == DRIVE ?
            drive_outputs(&drive, &request.drive, sample.encoder, now, tick.drive_pwm) : DRIVE_RUNNING;
        if (result != DRIVE_RUNNING) memset(tick.drive_pwm, 0, sizeof(tick.drive_pwm));
        // Each worker writes only its motor before the next telemetry snapshot.
        for (unsigned motor = 0; motor < MOTOR_COUNT; ++motor) {
            xTaskNotifyGive(workers[motor]);
        }
        for (unsigned motor = 0; motor < MOTOR_COUNT; ++motor) {
            ulTaskNotifyTake(pdFALSE, portMAX_DELAY);
        }
        portENTER_CRITICAL(&motion_lock);
        memcpy(drive_counts, sample.encoder, sizeof(drive_counts));
        if (result != DRIVE_RUNNING && motion.mode == DRIVE &&
            motion.generation == request.generation) {
            motion.drive.status = result;
            motion.mode = IDLE;
            ++motion.generation;
        }
        portEXIT_CRITICAL(&motion_lock);
        const uint32_t work_us = (uint32_t)(esp_timer_get_time() - now);
        if (work_us > sample.max_work_us) sample.max_work_us = work_us;
        if (work_us >= (unsigned)frame.control_ms * 1000) ++sample.over_budget_cycles;
        ++sample.control_cycles;
        xQueueOverwrite(motor_samples, &sample);
    }
}

static void imu_task(void *arg)
{
    (void)arg;
    while (true) {
        imu_sample_t sample;
        battery_poll();
        board_read_imu(&sample);
        xQueueOverwrite(imu_samples, &sample);
        vTaskDelay(pdMS_TO_TICKS(IMU_PERIOD_MS));
    }
}

static bool parse_values(const char *text, float *values, size_t count)
{
    for (size_t i = 0; i < count; ++i) {
        while (*text == ' ') {
            ++text;
        }
        char *end;
        values[i] = strtof(text, &end);
        if (end == text || !isfinite(values[i]) || (i + 1 < count && *end != ' ')) {
            return false;
        }
        text = end;
    }
    while (*text == ' ') {
        ++text;
    }
    return *text == '\0';
}

static bool whole_in_range(float value, int min, int max)
{
    return value >= min && value <= max && value == truncf(value);
}

static const char *handle_tuning(const char *command, char *response, size_t len)
{
    motor_sample_t sample = {0};
    xQueuePeek(motor_samples, &sample, 0);
    const int64_t now = esp_timer_get_time();

    portENTER_CRITICAL(&motion_lock);
    expire_motion(now);
    const tuning_config_t settings = config;
    const m1_profile_t profile = m1_profile;
    const int period = control_period_ms;
    motor_model_t models[MOTOR_COUNT];
    memcpy(models, motor_models, sizeof(models));
    const bool driving = motion.mode == DRIVE || motion.mode == AXES;
    bool idle = motion.mode == IDLE;
    portEXIT_CRITICAL(&motion_lock);

    for (unsigned i = 0; i < MOTOR_COUNT; ++i) {
        idle = idle && sample.power[i] == 0;
    }
    if (!strcmp(command, "GETCFG")) {
        const int shared_sign = settings.encoder_invert == TUNING_POLARITY_MASK ? -1 : 1;
        snprintf(response, len, "CFG1,%d,%.7g,%d,%d,%.7g,%.7g,%.7g,%.7g,%.7g,%.7g",
                 settings.counts_per_rev, settings.cutoff_hz, settings.pwm_limit,
                 shared_sign, settings.speed.kp, settings.speed.ki, settings.speed.kd,
                 settings.position.kp, settings.position.ki, settings.position.kd);
        return response;
    }
    const bool get4 = !strcmp(command, "GETCFG4");
    const bool get3 = get4 || !strcmp(command, "GETCFG3");
    if (get3 || !strcmp(command, "GETCFG2")) {
        int written = snprintf(response, len, "%s,%d,%.7g,%d,%d,%d,%.7g,%.7g,%.7g,%.7g,%.7g,%.7g",
                 get4 ? "CFG4" : get3 ? "CFG3" : "CFG2",
                 settings.counts_per_rev, settings.cutoff_hz, settings.pwm_limit,
                 settings.encoder_invert, settings.motor_invert, settings.speed.kp,
                 settings.speed.ki, settings.speed.kd, settings.position.kp,
                 settings.position.ki, settings.position.kd);
        if (get3 && written >= 0 && (size_t)written < len) {
            int appended = snprintf(response + written, len - written, ",%d,%d,%d,%d",
                     settings.dead_zone[0], settings.dead_zone[1], settings.dead_zone[2], settings.dead_zone[3]);
            if (get4 && appended >= 0 && (size_t)appended < len - written) {
                written += appended;
                snprintf(response + written, len - written, ",%.7g", settings.position_integral_window);
            }
        }
        return response;
    }
    if (!strcmp(command, "STOP")) {
        const int zero[MOTOR_COUNT] = {0};
        update_raw(zero);
        return "OK";
    }
    if (!strcmp(command, "M1")) {
        const pid_gains_t speed = profile.enabled ? profile.speed : settings.speed;
        const pid_gains_t position = profile.enabled ? profile.position : settings.position;
        snprintf(response, len, "M1PID,%u,%.7g,%u,%.7g,%.7g,%.7g,%.7g,%.7g,%.7g",
                 (unsigned)profile.enabled, profile.enabled ? profile.cutoff_hz : settings.cutoff_hz,
                 (unsigned)(profile.enabled ? profile.window_ms : ENCODER_PERIOD_MS),
                 speed.kp, speed.ki, speed.kd, position.kp, position.ki, position.kd);
        return response;
    }
    if (!strncmp(command, "M1 ", 3)) {
        if (!idle) return "ERR BUSY";
        m1_profile_t next = profile;
        if (!strcmp(command + 3, "GENERAL")) {
            next.enabled = 0;
        } else {
            float v[8];
            if (!parse_values(command + 3, v, 8) ||
                !whole_in_range(v[1], ENCODER_PERIOD_MS, ENCODER_WINDOW_MAX_MS)) return "ERR CFG";
            next = (m1_profile_t){
                .enabled = 1, .cutoff_hz = v[0], .window_ms = (uint32_t)v[1],
                .speed = {v[2], v[3], v[4]}, .position = {v[5], v[6], v[7]},
            };
            if (!valid_m1_profile(&next)) return "ERR CFG";
        }
        portENTER_CRITICAL(&motion_lock);
        m1_profile = next;
        ++motion.generation;
        portEXIT_CRITICAL(&motion_lock);
        return "OK";
    }
    if (!strncmp(command, "MODEL ", 6)) {
        float v[6];
        if (parse_values(command + 6, v, 1) && whole_in_range(v[0], 1, MOTOR_COUNT)) {
            const unsigned motor = (unsigned)v[0] - 1;
            const motor_model_t model = models[motor];
            snprintf(response, len, "MODEL,%u,%.6g,%.6g,%.6g,%.6g,%.6g", motor + 1,
                     model.static_pwm[0], model.static_pwm[1], model.pwm_per_rpm[0],
                     model.pwm_per_rpm[1], model.pwm_per_rpm_s);
            return response;
        }
        if (!idle) return "ERR BUSY";
        if (!parse_values(command + 6, v, 6) || !whole_in_range(v[0], 1, MOTOR_COUNT)) return "ERR CFG";
        const motor_model_t model = {{v[1], v[2]}, {v[3], v[4]}, v[5]};
        if (!tuning_model_valid(&model)) return "ERR CFG";
        portENTER_CRITICAL(&motion_lock);
        motor_models[(unsigned)v[0] - 1] = model;
        ++motion.generation;
        portEXIT_CRITICAL(&motion_lock);
        return "OK";
    }
    if (!strcmp(command, "SAVE")) {
        if (!idle) {
            return "ERR BUSY";
        }
        return storage_ready &&
            nvs_set_blob(tuning_store, "config4", &settings, sizeof(settings)) == ESP_OK &&
            nvs_set_blob(tuning_store, "pid_m1", &profile, sizeof(profile)) == ESP_OK &&
            nvs_set_blob(tuning_store, "motor_model1", models, sizeof(models)) == ESP_OK &&
            nvs_set_u16(tuning_store, "motor_hz", 1000 / period) == ESP_OK &&
            nvs_commit(tuning_store) == ESP_OK ? "OK" : "ERR NVS";
    }
    const bool cfg4 = !strncmp(command, "CFG4 ", 5);
    const bool cfg3 = cfg4 || !strncmp(command, "CFG3 ", 5);
    const bool cfg2 = cfg3 || !strncmp(command, "CFG2 ", 5);
    if (cfg2 || !strncmp(command, "CFG ", 4)) {
        float v[12 + MOTOR_COUNT];
        const int gains = cfg2 ? 5 : 4;
        if (!idle) {
            return "ERR BUSY";
        }
        if (!parse_values(command + gains, v, gains + 6 + (cfg3 ? MOTOR_COUNT : 0) + cfg4) ||
            !whole_in_range(v[0], 0, 1000000) ||
            !whole_in_range(v[2], 1, 100)) {
            return "ERR CFG";
        }
        int encoder_invert = settings.encoder_invert;
        int motor_invert = settings.motor_invert;
        if (cfg2) {
            if (!whole_in_range(v[3], 0, TUNING_POLARITY_MASK) ||
                !whole_in_range(v[4], 0, TUNING_POLARITY_MASK)) {
                return "ERR CFG";
            }
            encoder_invert = (int)v[3];
            motor_invert = (int)v[4];
        } else {
            if (v[3] != -1 && v[3] != 1) {
                return "ERR CFG";
            }
            const bool all_inverted = encoder_invert == TUNING_POLARITY_MASK;
            if ((v[3] == -1) != all_inverted) {
                encoder_invert = v[3] == -1 ? TUNING_POLARITY_MASK : 0;
            }
        }
        tuning_config_t new_config = {
            .counts_per_rev = (int)v[0], .cutoff_hz = v[1], .pwm_limit = (int)v[2],
            .encoder_invert = encoder_invert, .motor_invert = motor_invert,
            .speed = {v[gains], v[gains + 1], v[gains + 2]},
            .position = {v[gains + 3], v[gains + 4], v[gains + 5]},
            .position_integral_window = cfg4 ? v[11 + MOTOR_COUNT] : settings.position_integral_window,
        };
        for (unsigned i = 0; i < MOTOR_COUNT; ++i) {
            if (cfg3 && !whole_in_range(v[11 + i], 0, 100)) return "ERR CFG";
            new_config.dead_zone[i] = cfg3 ? (int)v[11 + i] : settings.dead_zone[i];
        }
        if (!tuning_config_valid(&new_config)) {
            return "ERR CFG";
        }
        portENTER_CRITICAL(&motion_lock);
        config = new_config;
        ++motion.generation;
        portEXIT_CRITICAL(&motion_lock);
        return "OK";
    }
    if (!strncmp(command, "RUN ", 4)) {
        float v[3];
        if (!parse_values(command + 4, v, 3) || !whole_in_range(v[0], 1, MOTOR_COUNT) ||
            !whole_in_range(v[1], SPEED, POSITION) ||
            fabsf(v[2]) > (v[1] == SPEED ? (v[0] == 1 ? M1_RPM_LIMIT : 3000) : 36000)) {
            return "ERR TARGET";
        }
        if (driving) return "ERR BUSY";
        if (!settings.counts_per_rev) {
            return "ERR CPR";
        }
        const unsigned motor = (unsigned)v[0] - 1;
        const mode_tune_t mode = (mode_tune_t)v[1];
        portENTER_CRITICAL(&motion_lock);
        if (motion.motor != motor || motion.mode != mode) {
            ++motion.generation;
        }
        motion.mode = mode;
        motion.motor = motor;
        motion.target = v[2];
        motion.deadline = now + tune_timeout_us;
        portEXIT_CRITICAL(&motion_lock);
        return "OK";
    }

    int number;
    if (!strncmp(command, "ZERO ", 5) &&
        rdk_read_ints(command + 5, &number, 1, 1, MOTOR_COUNT)) {
        if (!idle) {
            return "ERR BUSY";
        }
        portENTER_CRITICAL(&motion_lock);
        ++motion.zero[number - 1];
        portEXIT_CRITICAL(&motion_lock);
        return "OK";
    }
    if (!strncmp(command, "POLL ", 5) &&
        rdk_read_ints(command + 5, &number, 1, 1, MOTOR_COUNT)) {
        const unsigned motor = number - 1;
        portENTER_CRITICAL(&motion_lock);
        if (((motion.mode == SPEED || motion.mode == POSITION) && motion.motor == motor) ||
            (motion.mode == AXES && motion.axes[motor].mode != IDLE)) {
            motion.deadline = now + tune_timeout_us;
        }
        portEXIT_CRITICAL(&motion_lock);
        const mode_tune_t motor_mode = sample.axis_mode[motor];
        const mode_tune_t selected_mode = motor_mode == DRIVE ||
            (sample.mode == RAW && !sample.power[motor]) ? IDLE : motor_mode;
        const double target = selected_mode == SPEED || selected_mode == POSITION ?
                              sample.axis_target[motor] : 0;
        snprintf(response, len, "S1,%d,%" PRId64 ",%d,%.5g,%.5g,%.5g,%d,%" PRId64 ",%d",
                 number, sample.time_us / 1000, selected_mode, target, sample.rpm[motor],
                 sample.degrees[motor], sample.power[motor], sample.encoder[motor],
                 battery_read_mv());
        return response;
    }
    return "ERR TUNE";
}

static const char *apply_axis_batch(const int modes[MOTOR_COUNT],
                                    const float targets[MOTOR_COUNT], const float *rpm_limits,
                                    const int64_t *speed_end_us, bool track_position)
{
    portENTER_CRITICAL(&motion_lock);
    const int64_t now = esp_timer_get_time();
    expire_motion(now);
    const char *reply = "OK";
    bool needs_encoder = false, position = false;
    for (unsigned i = 0; i < MOTOR_COUNT; ++i) {
        position |= modes[i] == POSITION;
        needs_encoder |= modes[i] == SPEED || modes[i] == POSITION;
    }
    if (motion.mode != IDLE && motion.mode != AXES) {
        reply = "ERR BUSY";
    } else if (needs_encoder && !config.counts_per_rev) {
        reply = "ERR CPR";
    } else {
        if (motion.mode == IDLE) {
            memset(motion.axes, 0, sizeof(motion.axes));
            ++motion.generation;
        }
        if (position && ++motion.next_group == 0) ++motion.next_group;
        const uint32_t group = position ? motion.next_group : 0;
        bool running = false;
        for (unsigned i = 0; i < MOTOR_COUNT; ++i) {
            axis_command_t *axis = &motion.axes[i];
            const int mode = modes[i];
            if (mode >= IDLE) {
                *axis = (axis_command_t){
                    .mode = mode, .target = targets[i],
                    .rpm_limit = rpm_limits ? rpm_limits[i] : 0,
                    .speed_end_us = speed_end_us ? speed_end_us[i] : 0,
                    .generation = axis->generation + 1,
                    .group = mode == POSITION ? group : 0,
                    .track_position = mode == POSITION && track_position,
                };
            }
            running |= axis->mode != IDLE;
        }
        motion.mode = running ? AXES : IDLE;
        motion.deadline = now + tune_timeout_us;
    }
    portEXIT_CRITICAL(&motion_lock);
    return reply;
}

static const char *handle_demo(const char *command, char *response, size_t len)
{
    if (!strcmp(command, "INFO")) return "DEMO,1";
    if (!strcmp(command, "AXIS INFO")) return "AXIS,1";
    if (!strcmp(command, "BATCH INFO")) return "BATCH,2";
    if (!strcmp(command, "BATCH POLL")) {
        motor_sample_t sample = {0};
        xQueuePeek(motor_samples, &sample, 0);
        portENTER_CRITICAL(&motion_lock);
        const int64_t now = esp_timer_get_time();
        expire_motion(now);
        if (motion.mode == AXES) motion.deadline = now + tune_timeout_us;
        portEXIT_CRITICAL(&motion_lock);
        int written = snprintf(response, len, "A2,%" PRId64, sample.time_us / 1000);
        for (unsigned i = 0; i < MOTOR_COUNT && written >= 0 && (size_t)written < len; ++i) {
            const int extra = snprintf(response + written, len - written, ",%d,%.9g,%.6g,%d",
                                       sample.axis_mode[i], sample.degrees[i], sample.rpm[i], sample.power[i]);
            if (extra < 0) return "ERR AXIS";
            written += extra;
        }
        return written >= 0 && (size_t)written < len ? response : "ERR AXIS";
    }
    if (!strncmp(command, "BATCH ", 6)) {
        const bool drive = !strncmp(command + 6, "DRIVE ", 6);
        float values[2 * MOTOR_COUNT + 1];
        if (!parse_values(command + (drive ? 12 : 6), values, 2 * MOTOR_COUNT + drive) ||
            (drive && !whole_in_range(values[2 * MOTOR_COUNT], 5, 70))) return "ERR AXIS";
        // The drive option is still parsed for compatibility with existing hubs.
        bool changes = false;
        int modes[MOTOR_COUNT];
        float targets[MOTOR_COUNT];
        for (unsigned i = 0; i < MOTOR_COUNT; ++i) {
            const float mode = values[2 * i], target = values[2 * i + 1];
            if (!whole_in_range(mode, -1, RAW) ||
                (drive && mode != -1 && mode != POSITION) ||
                (mode <= IDLE && target != 0) ||
                (mode == SPEED && fabsf(target) > 750) ||
                (mode == POSITION && fabsf(target) > (drive ? 3600000 : 36000)) ||
                (mode == RAW && !whole_in_range(target, -100, 100))) return "ERR AXIS";
            changes |= mode >= IDLE;
            modes[i] = (int)mode;
            targets[i] = target;
        }
        if (!changes) return "ERR AXIS";
        return apply_axis_batch(modes, targets, NULL, NULL, false);
    }
    if (!strncmp(command, "AXIS ", 5)) {
        float v[3];
        if (!parse_values(command + 5, v, 3) || !whole_in_range(v[0], 1, MOTOR_COUNT) ||
            !whole_in_range(v[1], IDLE, RAW)) return "ERR AXIS";
        const unsigned motor = (unsigned)v[0] - 1;
        const mode_tune_t mode = (mode_tune_t)v[1];
        if ((mode == IDLE && v[2] != 0) ||
            (mode == SPEED && fabsf(v[2]) > 750) ||
            (mode == POSITION && fabsf(v[2]) > 36000) ||
            (mode == RAW && !whole_in_range(v[2], -100, 100))) return "ERR AXIS";

        portENTER_CRITICAL(&motion_lock);
        const int64_t now = esp_timer_get_time();
        expire_motion(now);
        const char *reply = "OK";
        if (motion.mode != IDLE && motion.mode != AXES) {
            reply = "ERR BUSY";
        } else if ((mode == SPEED || mode == POSITION) && !config.counts_per_rev) {
            reply = "ERR CPR";
        } else if (mode != IDLE || motion.mode == AXES) {
            if (motion.mode == IDLE) {
                memset(motion.axes, 0, sizeof(motion.axes));
                ++motion.generation;
                motion.mode = AXES;
            }
            axis_command_t *axis = &motion.axes[motor];
            *axis = (axis_command_t){.mode = mode, .target = v[2], .generation = axis->generation + 1};
            bool active = false;
            for (unsigned i = 0; i < MOTOR_COUNT; ++i) {
                active = active || motion.axes[i].mode != IDLE;
            }
            if (!active) {
                motion.mode = IDLE;
                ++motion.generation;
            }
            motion.deadline = now + tune_timeout_us;
        }
        portEXIT_CRITICAL(&motion_lock);
        return reply;
    }
    if (!strncmp(command, "MOVE ", 5)) {
        int v[7];
        if (!rdk_read_ints(command + 5, v, 7, -2000000, 2000000) || v[0] <= 0 ||
            v[1] < 1 || v[1] > MOTOR_COUNT || v[2] < 1 || v[2] > MOTOR_COUNT || v[1] == v[2] ||
            abs(v[5]) > 70 || abs(v[6]) > 70 ||
            (v[3] != 0 && !v[5]) || (v[4] != 0 && !v[6])) {
            return "ERR DRIVE";
        }
        portENTER_CRITICAL(&motion_lock);
        const int64_t now = esp_timer_get_time();
        expire_motion(now);
        const bool idle = motion.mode == IDLE;
        if (idle) {
            motion.drive = (drive_job_t){.id = v[0], .motor = {v[1] - 1, v[2] - 1},
                .ticks = {v[3], v[4]}, .pwm = {v[5], v[6]}, .status = DRIVE_RUNNING};
            motion.deadline = now + tune_timeout_us;
            motion.mode = DRIVE;
            ++motion.generation;
        }
        portEXIT_CRITICAL(&motion_lock);
        return idle ? "OK" : "ERR BUSY";
    }

    int id;
    if (strncmp(command, "POLL ", 5) || !rdk_read_ints(command + 5, &id, 1, 1, 2000000)) {
        return "ERR DRIVE";
    }
    int64_t counts[MOTOR_COUNT];
    portENTER_CRITICAL(&motion_lock);
    const int64_t now = esp_timer_get_time();
    expire_motion(now);
    const drive_job_t job = motion.drive;
    if (motion.mode == DRIVE && job.id == id) motion.deadline = now + tune_timeout_us;
    memcpy(counts, drive_counts, sizeof(counts));
    portEXIT_CRITICAL(&motion_lock);
    if (job.id != id) return "ERR ID";
    static const char *const states[] = {"RUN", "DONE", "ABORTED", "STALLED", "TIMEOUT"};
    snprintf(response, len, "D1,%d,%s,%" PRId64 ",%" PRId64 ",%" PRId64 ",%" PRId64,
             job.id, states[job.status], counts[0], counts[1], counts[2], counts[3]);
    return response;
}

static const char *handle_request(uint8_t type, const char *command, char *response, size_t len)
{
    if (type == RDK_TEST) {
        return "I RECIEVED TEST";
    }
    if (type == RDK_TELEMETRY) {
        if (!strcmp(command, "TELEMETRY_STOP")) {
            return "TELEMETRY STOPPED";
        }
        // O runtime nativo usa GET TELEM/GET TELEM POS para alimentar seu cache.
        return "ERR";
    }
    if (type != RDK_CMD && type != RDK_CONTROL) {
        return "ERR";
    }

    if (!strncmp(command, "DEMO ", 5)) {
        return handle_demo(command + 5, response, len);
    }
    if (!strncmp(command, "TUNE ", 5)) {
        return handle_tuning(command + 5, response, len);
    }

    int power[MOTOR_COUNT] = {0};
    if (!strncmp(command, "SET MOTORS ", 11)) {
        if (!rdk_read_ints(command + 11, power, MOTOR_COUNT, -100, 100)) {
            return "ERR";
        }
        update_raw(power);
        return "OK";
    }
    if (!strncmp(command, "SET OUT ", 8)) {
        const char *value = command + 8;
        if (!strncmp(value, "RAW ", 4)) {
            value += 4;
        }
        if (!rdk_read_ints(value, power, 1, -100, 100)) {
            return "ERR";
        }
        update_raw(power);
        return "OK";
    }
    if (!strcmp(command, "CLR OUT")) {
        update_raw(power);
        return "OK";
    }
    if (!strncmp(command, "SET LED ", 8)) {
        int values[3];
        if (!rdk_read_ints(command + 8, values, 3, 0, 255)) {
            return "ERR";
        }
        const uint8_t rgb[] = {values[0], values[1], values[2]};
        if (!board_set_rgb(rgb)) {
            return "ERR";
        }
        vTaskDelay(pdMS_TO_TICKS(2)); // Tempo de latch entre duas escritas WS2812.
        return "OK";
    }
    if (!strcmp(command, "GET INFO")) {
        return "INFO,open_rdk_lite,traction_module,4,MPU6050,WS2812";
    }
    if (!strcmp(command, "GET BAUD")) {
        return "B,512000";
    }
    if (!strcmp(command, "GET WIFI")) {
        wifi_link_status(response, len);
        return response;
    }
    if (!strcmp(command, "GET BATTERY")) {
        snprintf(response, len, "BAT,%d", battery_read_mv());
        return response;
    }
    if (!strcmp(command, "GET IMU RAW")) {
        imu_sample_t imu = {0};
        xQueuePeek(imu_samples, &imu, 0);
        if (!imu.valid) {
            return "IMU_RAW,0";
        }
        snprintf(response, len, "IMU_RAW,1,%d,%d,%d,%d,%d,%d",
            imu.accel[0], imu.accel[1], imu.accel[2], imu.gyro[0], imu.gyro[1], imu.gyro[2]);
        return response;
    }

    motor_sample_t sample = {0};
    xQueuePeek(motor_samples, &sample, 0);
    if (!strcmp(command, "GET ENCODERS")) {
        snprintf(response, len, "ENC,%" PRId64 ",%" PRId64 ",%" PRId64 ",%" PRId64
            ",%d,%d,%d,%d", sample.count[0], sample.count[1], sample.count[2], sample.count[3],
            sample.power[0], sample.power[1], sample.power[2], sample.power[3]);
    } else if (!strcmp(command, "GET TELEM")) {
        const double target = sample.mode == SPEED && sample.motor == 0 ? sample.target : 0;
        snprintf(response, len, "T,%.2f,%.2f,%d,%d", target, sample.rpm[0],
                 sample.power[0], sample.power[0]);
    } else if (!strcmp(command, "GET TELEM POS")) {
        const double target = sample.mode == POSITION && sample.motor == 0 ? sample.target : 0;
        snprintf(response, len, "TP,%.4f,%.4f,%d,%d,0", target, sample.degrees[0],
                 sample.power[0], sample.power[0]);
    } else {
        return "ERR";
    }
    return response;
}

enum { PROGRAM_LIMIT = 400, P_BATCH = 1, P_DRIVE, P_WAIT, P_LIGHT, P_DRIVE_RPM };
typedef struct {
    int op, option, modes[MOTOR_COUNT];
    float values[MOTOR_COUNT], seconds[MOTOR_COUNT];
    rdk_stop_t stops[MOTOR_COUNT];
} program_step_t;
typedef struct {
    int mode, group;
    float target, rpm_limit;
    int64_t until, settled;
    rdk_stop_t stop;
} program_axis_t;
typedef struct {
    const char *reason;
    unsigned motor;
    float target, degrees, rpm;
    int power;
} program_failure_t;
static struct {
    int id, count, cursor, pending_count;
    bool running, barrier, retained_output;
    const char *state;
    int64_t wait_until;
    bool loaded[PROGRAM_LIMIT];
    uint16_t pending[PROGRAM_LIMIT];
    program_step_t steps[PROGRAM_LIMIT];
    program_axis_t axes[MOTOR_COUNT];
    program_failure_t failure;
} program;
static SemaphoreHandle_t program_lock;

static bool execution_active(void)
{
    xSemaphoreTake(program_lock, portMAX_DELAY);
    const bool active = program.running;
    xSemaphoreGive(program_lock);
    return active;
}

static void program_finish(const char *state)
{
    if (strcmp(state, "DONE") || !program.retained_output) {
        const int zeros[MOTOR_COUNT] = {0};
        update_raw(zeros);
        program.retained_output = false;
    }
    program.running = false;
    program.state = state;
}

static void program_record_failure(const char *reason, unsigned motor, float target,
                                   const motor_sample_t *sample)
{
    program.failure = (program_failure_t){.reason = reason, .motor = motor, .target = target};
    if (motor > 0 && motor <= MOTOR_COUNT) {
        const unsigned i = motor - 1;
        program.failure.degrees = sample->degrees[i];
        program.failure.rpm = sample->rpm[i];
        program.failure.power = sample->power[i];
    }
}

static bool program_batch(const program_step_t *step, int group, const motor_sample_t *sample, int64_t now)
{
    int modes[MOTOR_COUNT];
    int64_t speed_end_us[MOTOR_COUNT] = {0};
    float targets[MOTOR_COUNT], rpm_limits[MOTOR_COUNT] = {0};
    const bool rpm_drive = step->op == P_DRIVE_RPM;
    const bool drive = rpm_drive || step->op == P_DRIVE;
    float duration = 20;
    for (int i = 0; i < MOTOR_COUNT; ++i) {
        const int mode = step->modes[i];
        const bool relative = mode == 4 || (drive && mode == POSITION);
        const float target = step->values[i] + (relative ? sample->degrees[i] : 0);
        if (!isfinite(target) || fabsf(target) > (drive ? 3600000 : 36000)) {
            program_record_failure("TARGET_RANGE", i + 1, target, sample);
            return false;
        }
        modes[i] = relative ? POSITION : mode;
        targets[i] = target;
        if (mode == SPEED) {
            speed_end_us[i] = now + (int64_t)(step->seconds[i] * 1000000);
        } else if (rpm_drive && mode == POSITION) {
            rpm_limits[i] = step->seconds[i];
            const float nominal_seconds = fabsf(step->values[i]) / (6 * rpm_limits[i]);
            duration = fmaxf(duration, 4 + 2 * nominal_seconds);
        } else if (modes[i] == POSITION) {
            const float nominal_seconds = fabsf(target - sample->degrees[i]) / (6 * TUNING_POSITION_MAX_RPM);
            duration = fmaxf(duration, 4 + 2 * nominal_seconds);
        }
    }
    const char *result = apply_axis_batch(modes, targets, rpm_limits, speed_end_us, false);
    if (!strcmp(result, "OK")) {
        for (int i = 0; i < MOTOR_COUNT; ++i) {
            const int mode = modes[i];
            if (mode < IDLE) continue;
            const float seconds = mode == POSITION ? duration : step->seconds[i];
            program.axes[i] = (program_axis_t){
                .mode = mode, .group = group, .target = targets[i],
                .rpm_limit = rpm_limits[i],
                .until = mode == SPEED ? speed_end_us[i] : now + (int64_t)(seconds * 1000000),
                .stop = step->stops[i],
            };
        }
        return true;
    }
    const char *reason = !strcmp(result, "ERR CPR") ? "ENCODER_CONFIG" :
                         !strcmp(result, "ERR BUSY") ? "BUSY" : "BATCH";
    program_record_failure(reason, 0, 0, sample);
    return false;
}

static unsigned program_active(void)
{
    unsigned active = 0;
    for (int i = 0; i < MOTOR_COUNT; ++i) if (program.axes[i].mode) active |= 1u << i;
    return active;
}

static bool program_axis_settled(const program_axis_t *axis, int64_t now)
{
    const int64_t hold_us = axis->rpm_limit > 0 ? 250000 : 130000;
    return axis->settled && now - axis->settled >= hold_us;
}

static void program_tick(int64_t now)
{
    if (!program.running) return;
    motor_sample_t sample = {0};
    xQueuePeek(motor_samples, &sample, 0);
    portENTER_CRITICAL(&motion_lock);
    expire_motion(now);
    const bool healthy = !program_active() || motion.mode == AXES;
    if (motion.mode == AXES) motion.deadline = now + tune_timeout_us;
    const int cpr = config.counts_per_rev;
    portEXIT_CRITICAL(&motion_lock);
    if (!healthy) {
        program_record_failure("MOTION_INTERRUPTED", 0, 0, &sample);
        program_finish("FAIL");
        return;
    }
    for (int i = 0; i < MOTOR_COUNT; ++i) {
        program_axis_t *axis = &program.axes[i];
        if (axis->mode != POSITION) continue;
        const bool rpm_position = axis->rpm_limit > 0;
        const float tolerance = rpm_position ?
            brake_release_tolerance(cpr) : axis_position_tolerance(cpr, false);
        const float max_settled_rpm = rpm_position ? 5 : 10;
        if ((!rpm_position || sample.axis_holding[i]) &&
            fabsf(sample.degrees[i] - axis->target) <= tolerance &&
            fabsf(sample.rpm[i]) <= max_settled_rpm) {
            if (!axis->settled) axis->settled = now;
        } else {
            axis->settled = 0;
        }
        if (now >= axis->until && !program_axis_settled(axis, now)) {
            program_record_failure(axis->rpm_limit > 0 ? "RPM_TIMEOUT" : "POSITION_TIMEOUT",
                                   i + 1, axis->target, &sample);
            program_finish("FAIL");
            return;
        }
    }
    int stop_modes[MOTOR_COUNT] = {-1, -1, -1, -1};
    float stop_targets[MOTOR_COUNT] = {0};
    bool stopping = false;
    for (int i = 0; i < MOTOR_COUNT; ++i) {
        const program_axis_t axis = program.axes[i];
        bool done = axis.mode && now >= axis.until;
        if (axis.mode == POSITION) {
            done = true;
            for (int j = 0; j < MOTOR_COUNT; ++j) {
                const program_axis_t peer = program.axes[j];
                if (peer.mode == POSITION && peer.group == axis.group &&
                    !program_axis_settled(&peer, now)) done = false;
            }
        }
        if (!done) continue;
        stop_modes[i] = axis.stop == RDK_STOP_BRAKE ? BRAKE :
            axis.stop == RDK_STOP_HOLD ? POSITION : IDLE;
        if (axis.stop == RDK_STOP_HOLD)
            stop_targets[i] = axis.mode == POSITION ? axis.target : sample.degrees[i];
        stopping = true;
    }
    if (stopping) {
        const char *reply = apply_axis_batch(stop_modes, stop_targets, NULL, NULL, true);
        if (strcmp(reply, "OK")) {
            program_record_failure(!strcmp(reply, "ERR CPR") ? "ENCODER_CONFIG" : "BATCH", 0, 0, &sample);
            program_finish("FAIL");
            return;
        }
        for (unsigned i = 0; i < MOTOR_COUNT; ++i) {
            if (stop_modes[i] < 0) continue;
            program.axes[i] = (program_axis_t){0};
            program.retained_output |= stop_modes[i] != IDLE;
        }
    }

    for (int pass = 0; pass < 4; ++pass) {
        unsigned blocked = program_active();
        int waiting = 0;
        for (int k = 0; k < program.pending_count; ++k) {
            const int index = program.pending[k];
            const program_step_t *step = &program.steps[index];
            unsigned mask = 0;
            for (int i = 0; i < MOTOR_COUNT; ++i) if (step->modes[i] > IDLE) mask |= 1u << i;
            if (blocked & mask) program.pending[waiting++] = index;
            else if (!program_batch(step, index, &sample, now)) { program_finish("FAIL"); return; }
            blocked |= mask;
        }
        program.pending_count = waiting;
        if (program.barrier && (waiting || program_active())) return;
        program.barrier = false;
        if (now < program.wait_until) return;
        if (program.cursor >= program.count) {
            if (!waiting && !program_active()) program_finish("DONE");
            return;
        }
        const int index = program.cursor;
        const program_step_t *step = &program.steps[index];
        if ((step->op == P_DRIVE || step->op == P_DRIVE_RPM) && (waiting || program_active())) return;
        ++program.cursor;
        if (step->op == P_WAIT) {
            program.wait_until = now + (int64_t)(step->values[0] * 1000000);
        } else if (step->op == P_LIGHT) {
            const unsigned rgb = step->option;
            const uint8_t color[] = {rgb >> 16, rgb >> 8, rgb};
            if (!board_set_rgb(color)) {
                program_record_failure("LIGHT", 0, 0, &sample);
                program_finish("FAIL");
                return;
            }
            return;
        } else {
            program.pending[program.pending_count++] = index;
            program.barrier = step->op == P_DRIVE || step->op == P_DRIVE_RPM;
        }
    }
}

static void execution_task(void *arg)
{
    (void)arg;
    TickType_t wake = xTaskGetTickCount();
    for (;;) {
        xSemaphoreTake(program_lock, portMAX_DELAY);
        program_tick(esp_timer_get_time());
        xSemaphoreGive(program_lock);
        xTaskDelayUntil(&wake, pdMS_TO_TICKS(10));
    }
}

static bool motors_idle(void)
{
    motor_sample_t sample = {0};
    xQueuePeek(motor_samples, &sample, 0);
    portENTER_CRITICAL(&motion_lock);
    expire_motion(esp_timer_get_time());
    bool idle = motion.mode == IDLE;
    portEXIT_CRITICAL(&motion_lock);
    for (int i = 0; i < MOTOR_COUNT; ++i) idle &= sample.power[i] == 0;
    return idle;
}

bool rdk_execution_idle(void)
{
    return !execution_active() && motors_idle();
}

const char *rdk_execution_set_angle(unsigned motor, float target, bool enabled)
{
    int modes[MOTOR_COUNT] = {-1, -1, -1, -1};
    float targets[MOTOR_COUNT] = {0};
    modes[motor] = enabled ? POSITION : IDLE;
    targets[motor] = target;
    xSemaphoreTake(program_lock, portMAX_DELAY);
    const char *reply = program.running ? "ERR BUSY" : apply_axis_batch(modes, targets, NULL, NULL, enabled);
    xSemaphoreGive(program_lock);
    return reply;
}

void rdk_execution_keep_angles(void)
{
    portENTER_CRITICAL(&motion_lock);
    const int64_t now = esp_timer_get_time();
    expire_motion(now);
    if (motion.mode == AXES) motion.deadline = now + tune_timeout_us;
    portEXIT_CRITICAL(&motion_lock);
}

bool rdk_execution_begin(int op, const rdk_lua_axes_t *axes)
{
    xSemaphoreTake(program_lock, portMAX_DELAY);
    const bool idle = !program.running && motors_idle();
    if (idle) {
        memset(program.axes, 0, sizeof(program.axes));
        program.cursor = program.pending_count = 0;
        program.barrier = false;
        program.retained_output = false;
        program.wait_until = 0;
        program.failure = (program_failure_t){0};
        program.steps[0] = (program_step_t){.op = op};
        memcpy(program.steps[0].modes, axes->modes, sizeof(axes->modes));
        memcpy(program.steps[0].values, axes->targets, sizeof(axes->targets));
        memcpy(program.steps[0].seconds, axes->durations, sizeof(axes->durations));
        memcpy(program.steps[0].stops, axes->stops, sizeof(axes->stops));
        program.count = 1;
        program.state = "RUN";
        program.running = true;
        program.id = 0;
    }
    xSemaphoreGive(program_lock);
    return idle;
}

int rdk_execution_result(char *error, size_t len)
{
    xSemaphoreTake(program_lock, portMAX_DELAY);
    int result = 0;
    if (program.state && !strcmp(program.state, "DONE")) {
        // Wait for the motor coordinator to publish the zero-PWM sample.
        result = program.retained_output || motors_idle() ? 1 : 0;
    } else if (!program.running) {
        const program_failure_t f = program.failure;
        if (f.motor) {
            snprintf(error, len, "%s M%u: alvo %.1f°, posição %.1f°, %.1f RPM, PWM %d%%",
                     f.reason, f.motor, f.target, f.degrees, f.rpm, f.power);
        } else {
            snprintf(error, len, "%s", f.reason ? f.reason : "Movimento interrompido");
        }
        result = -1;
    }
    xSemaphoreGive(program_lock);
    return result;
}

void rdk_execution_stop(void)
{
    xSemaphoreTake(program_lock, portMAX_DELAY);
    program_finish("STOP");
    xSemaphoreGive(program_lock);
}

void rdk_encoder_read(unsigned motor, float *degrees, float *rpm, int64_t *counts)
{
    motor_sample_t sample = {0};
    xQueuePeek(motor_samples, &sample, 0);
    *degrees = sample.degrees[motor];
    *rpm = sample.rpm[motor];
    *counts = sample.encoder[motor];
}

static const char *append_motor_sample(char *response, size_t length, int used)
{
    motor_sample_t sample = {0};
    xQueuePeek(motor_samples, &sample, 0);
    if (used < 0 || (size_t)used >= length) return "ERR TELEM";
    used += snprintf(response + used, length - used, ",%" PRId64, sample.time_us / 1000);
    for (int i = 0; i < MOTOR_COUNT && used >= 0 && (size_t)used < length; ++i) {
        used += snprintf(response + used, length - used, ",%d,%.9g,%.6g,%d",
                         sample.axis_mode[i], sample.degrees[i], sample.rpm[i], sample.power[i]);
    }
    return used >= 0 && (size_t)used < length ? response : "ERR TELEM";
}

static const char *resource_command(const char *command, char *out, size_t len)
{
    if (!strcmp(command, "RATE")) {
        portENTER_CRITICAL(&motion_lock);
        const int hz = 1000 / control_period_ms;
        portEXIT_CRITICAL(&motion_lock);
        snprintf(out, len, "RATE,%d,%d", hz, 1000 / ENCODER_PERIOD_MS);
        return out;
    }
    int hz;
    if (!strncmp(command, "RATE ", 5)) {
        if (!rdk_read_ints(command + 5, &hz, 1, 100, 500) || !valid_control_rate(hz))
            return "ERR RATE";
        if (rdk_lua_busy() || !rdk_execution_idle()) return "ERR BUSY";
        portENTER_CRITICAL(&motion_lock);
        control_period_ms = 1000 / hz;
        portEXIT_CRITICAL(&motion_lock);
        return "OK";
    }
    if (!strcmp(command, "CONTROL")) {
        motor_sample_t sample = {0};
        xQueuePeek(motor_samples, &sample, 0);
        snprintf(out, len, "CONTROL,%d,%" PRId64 ",%" PRIu32 ",%" PRIu32 ",%" PRIu32 ",%" PRIu32,
                 sample.control_ms * 1000, sample.time_us, sample.control_cycles,
                 sample.max_interval_us, sample.max_work_us, sample.over_budget_cycles);
        return out;
    }
    if (!strcmp(command, "PERF")) {
        const unsigned caps = MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT;
        snprintf(out, len, "SYS,%" PRId64 ",%zu,%zu,%zu",
                 esp_timer_get_time(), heap_caps_get_free_size(caps),
                 heap_caps_get_minimum_free_size(caps), heap_caps_get_largest_free_block(caps));
        return out;
    }
#if CONFIG_FREERTOS_GENERATE_RUN_TIME_STATS
    if (!strncmp(command, "TASK ", 5)) {
        TaskHandle_t task = xTaskGetHandle(command + 5);
        if (!task) return "ERR TASK";
        TaskStatus_t status;
        vTaskGetInfo(task, &status, pdTRUE, eInvalid);
        snprintf(out, len, "TASK,%s,%lu,%lu", status.pcTaskName,
                 (unsigned long)status.ulRunTimeCounter, (unsigned long)status.usStackHighWaterMark);
        return out;
    }
#endif
    return "ERR SYS";
}

static const char *program_command(const char *command, char *response, size_t length)
{
    if (!strcmp(command, "INFO")) return "PROG,1";
    if (!strcmp(command, "DRIVE RPM")) return "DRIVE_RPM,1";
    if (!strncmp(command, "BEGIN ", 6)) {
        int v[2];
        if (!rdk_read_ints(command + 6, v, 2, 1, 16777215) || v[1] > PROGRAM_LIMIT) return "ERR PLAN";
        if (program.id == v[0] && program.count == v[1]) return "OK";
        if (program.running) return "ERR BUSY";
        memset(&program, 0, sizeof(program));
        program.id = v[0];
        program.count = v[1];
        program.state = "LOAD";
        return "OK";
    }
    if (!strncmp(command, "PUT ", 4)) {
        float v[16];
        if (!parse_values(command + 4, v, 16) ||
            !whole_in_range(v[0], 1, 16777215) || (int)v[0] != program.id ||
            !whole_in_range(v[1], 0, program.count - 1) ||
            !whole_in_range(v[2], P_BATCH, P_DRIVE_RPM) ||
            !whole_in_range(v[3], 0, 16777215) || strcmp(program.state, "LOAD")) return "ERR PLAN";
        program_step_t step = {.op = (int)v[2], .option = (int)v[3]};
        const bool drive = step.op == P_DRIVE || step.op == P_DRIVE_RPM;
        bool has_axes = false;
        for (int i = 0; i < MOTOR_COUNT; ++i) {
            const float mode = v[4 + 3*i], value = v[5 + 3*i], seconds = v[6 + 3*i];
            if (!whole_in_range(mode, -1, 4) || mode == IDLE ||
                (mode == SPEED && (fabsf(value) < 50 || fabsf(value) > 750)) ||
                (mode == RAW && !whole_in_range(value, -100, 100)) ||
                ((mode == RAW || mode == SPEED) && (seconds < .1f || seconds > 10)) ||
                ((mode == POSITION || mode == 4) && fabsf(value) > 36000) ||
                (drive && mode != -1 && mode != POSITION) ||
                (step.op == P_DRIVE_RPM && mode == POSITION && (seconds < 1 || seconds > 750)) ||
                (mode == -1 && i != 0 && value != 0)) return "ERR PLAN";
            has_axes |= mode > IDLE;
            step.modes[i] = (int)mode;
            step.values[i] = value;
            step.seconds[i] = seconds;
        }
        if (((step.op == P_BATCH || drive) != has_axes) ||
            (step.op == P_DRIVE_RPM && step.option != 0) ||
            (step.op == P_DRIVE && (step.option < 5 || step.option > 70)) ||
            (step.op == P_WAIT && (step.values[0] < 0 || step.values[0] > 5))) return "ERR PLAN";
        program.steps[(int)v[1]] = step;
        program.loaded[(int)v[1]] = true;
        return "OK";
    }
    int id;
    const char *value = strchr(command, ' ');
    if (!value || !rdk_read_ints(value + 1, &id, 1, 1, 16777215) || id != program.id) return "ERR PLAN";
    if (!strncmp(command, "START ", 6)) {
        if (strcmp(program.state, "LOAD")) return "OK";
        for (int i = 0; i < program.count; ++i) if (!program.loaded[i]) return "ERR INCOMPLETE";
        motor_sample_t sample = {0};
        xQueuePeek(motor_samples, &sample, 0);
        portENTER_CRITICAL(&motion_lock);
        expire_motion(esp_timer_get_time());
        bool idle = motion.mode == IDLE;
        portEXIT_CRITICAL(&motion_lock);
        for (int i = 0; i < MOTOR_COUNT; ++i) idle &= sample.power[i] == 0;
        if (!idle) return "ERR BUSY";
        program.running = true;
        program.state = "RUN";
        return "OK";
    }
    if (!strncmp(command, "STOP ", 5)) {
        if (program.running || !strcmp(program.state, "LOAD")) program_finish("STOP");
        return "OK";
    }
    if (!strncmp(command, "WHY ", 4)) {
        const program_failure_t failure = program.failure;
        if (strcmp(program.state, "FAIL") || !failure.reason) return "ERR PLAN";
        const int used = snprintf(response, length, "WHY,%s,%u,%.9g,%.9g,%.6g,%d",
                                  failure.reason, failure.motor, failure.target,
                                  failure.degrees, failure.rpm, failure.power);
        return used >= 0 && (size_t)used < length ? response : "ERR PLAN";
    }
    if (!strncmp(command, "POLL ", 5)) {
        const int used = snprintf(response, length, "PR,%s,%d", program.state, program.cursor);
        return append_motor_sample(response, length, used);
    }
    return "ERR PLAN";
}

static const char *wifi_setup(const char *command, char *response, size_t length)
{
    if (!strcmp(command, "WIFI SCAN")) return wifi_link_scan(-2, response, length);
    if (!strcmp(command, "WIFI SCAN STATUS")) return wifi_link_scan(-1, response, length);
    if (!strncmp(command, "WIFI SCAN GET ", 14)) {
        int index;
        if (!rdk_read_ints(command + 14, &index, 1, 0, 31)) return "ERR SCAN";
        return wifi_link_scan(index, response, length);
    }
    if (!strcmp(command, "WIFI GET CONFIG")) {
        wifi_link_get_config(response, length);
        return response;
    }
    if (strncmp(command, "WIFI SET ", 9)) return "ERR WIFI INPUT";
    motor_sample_t sample = {0};
    xQueuePeek(motor_samples, &sample, 0);
    portENTER_CRITICAL(&motion_lock);
    expire_motion(esp_timer_get_time());
    bool idle = motion.mode == IDLE;
    portEXIT_CRITICAL(&motion_lock);
    for (unsigned i = 0; i < MOTOR_COUNT; ++i) idle = idle && sample.power[i] == 0;
    return idle ? wifi_link_set_config(command + 9) : "ERR BUSY";
}


#include "esp_random.h"
static char web_key[25];
static unsigned web_id;
static int64_t web_deadline;
static void load_web_key(void) {
    nvs_handle_t store;
    if(nvs_open("rdk_wifi",NVS_READWRITE,&store)!=ESP_OK) return;
    size_t size=sizeof(web_key);
    if(nvs_get_str(store,"web_key",web_key,&size)!=ESP_OK || size!=sizeof(web_key)){
        uint8_t bytes[12];
        esp_fill_random(bytes,sizeof(bytes));
        for(int i=0;i<12;i++) snprintf(web_key+i*2,3,"%02x",bytes[i]);
        if(nvs_set_str(store,"web_key",web_key)!=ESP_OK || nvs_commit(store)!=ESP_OK) web_key[0]=0;
    }
    nvs_close(store);
}
// Called only by the serial link task, which owns the Lua upload buffer.
static const char *web_command(const char *cmd,char *out,size_t cap) {
    unsigned id;
    char op[8];
    if(sscanf(cmd,"%7s %u",op,&id)!=2 || !id || id>16777215 ||
        (strcmp(op,"BEGIN") && strcmp(op,"PUT") && strcmp(op,"RUN") &&
         strcmp(op,"STOP") && strcmp(op,"POLL") && strcmp(op,"TRACE") && strcmp(op,"FAIL"))) return "ERR CMD";
    if(rdk_lua_busy() && (web_id!=id || !strcmp(op,"RUN"))) return "ERR BUSY";
    const char *r=rdk_lua_command(cmd,out,cap,false);
    if(!strcmp(op,"RUN") && !strcmp(r,"OK")) {
        web_id=id;
        web_deadline=esp_timer_get_time()+800000;
    }
    if(!strncmp(r,"LR,",3)){
        if(web_id==id && !strncmp(r,"LR,RUN,",7)) web_deadline=esp_timer_get_time()+800000;
        return append_motor_sample(out,cap,strlen(out));
    }
    return r;
}
static size_t respond(const uint8_t *request, uint8_t *frame, bool network)
{
    const size_t len = request[0];
    if (len == 0) {
        const int stop[MOTOR_COUNT] = {0};
        if (request[1] == 0x01 && !execution_active() && !rdk_lua_busy()) {
            update_raw(stop);
        }
        return rdk_discovery_reply(frame, request[1]);
    }

    char command[RDK_MAX_PAYLOAD + 1];
    memcpy(command, request + 1, len);
    command[len] = '\0';
    const uint8_t type = request[len + 1];
    const uint8_t *seq = request + len + 2;
    char response[RDK_MAX_PAYLOAD + 1];
    const char *key = wifi_link_key();
    if (memchr(command, '\0', len)) return rdk_reply(frame, type, seq, "ERR");
    if (!network && type == RDK_CMD && !strcmp(command,"WEB KEY"))
        return rdk_reply(frame,type,seq,web_key[0]?web_key:"ERR");
    if (!network && type == RDK_CMD && !strncmp(command,"WEB ",4))
        return rdk_reply(frame,type,seq,web_command(command+4,response,sizeof(response)));
    if (type == RDK_CMD && !strncmp(command, "LUA ", 4)) {
        const char *reply = rdk_lua_command(command + 4, response, sizeof(response), network);
        if (reply == response && !strncmp(response, "LR,", 3))
            reply = append_motor_sample(response, sizeof(response), strlen(response));
        return rdk_reply(frame, type, seq, reply);
    }
    if (type == RDK_CMD && !strncmp(command, "SYS ", 4))
        return rdk_reply(frame, type, seq, resource_command(command + 4, response, sizeof(response)));
    if (type == RDK_CMD && !strncmp(command, "PROG ", 5)) {
        if (rdk_lua_busy()) return rdk_reply(frame, type, seq, "ERR BUSY");
        xSemaphoreTake(program_lock, portMAX_DELAY);
        const char *reply = program_command(command + 5, response, sizeof(response));
        const size_t size = rdk_reply(frame, type, seq, reply);
        xSemaphoreGive(program_lock);
        return size;
    }
    if (!strcmp(command, "TUNE STOP")) {
        if (rdk_lua_busy()) rdk_lua_cancel();
        if (execution_active()) rdk_execution_stop();
    }
    if ((execution_active() || rdk_lua_busy()) && strcmp(command, "TUNE STOP") &&
        strncmp(command, "GET ", 4) && strncmp(command, "TUNE POLL", 9))
        return rdk_reply(frame, type, seq, "ERR BUSY");
    const char *text = memchr(command, '\0', len) ? "ERR" :
        !strcmp(command, "GET WIFI KEY") ?
            (network || type != RDK_CMD || !key[0] ? "ERR" : key) :
        !strncmp(command, "WIFI ", 5) ?
            (network || type != RDK_CMD ? "ERR USB" : wifi_setup(command, response, sizeof(response))) :
        !strncmp(command, "CONTROLLER NAME ", 16) ?
            (type != RDK_CMD ? "ERR" : controller_name_command(command + 16, response, sizeof(response))) :
        handle_request(type, command, response, sizeof(response));
    if (strncmp(text, "ERR", 3) && strncmp(command, "TUNE ", 5)) {
        update_raw(NULL);
    }
    return rdk_reply(frame, type, seq, text);
}

static bool network_auth(const uint8_t *request, uint8_t *frame, size_t *length)
{
    static const char prefix[] = "NET AUTH ";
    const size_t prefix_len = sizeof(prefix) - 1;
    const char *key = wifi_link_key();
    const size_t token_len = strlen(key);
    const size_t len = request[0];
    if (len == 0) {
        *length = 0;
        return false;
    }
    bool valid = false;
    if (request[len + 1] == RDK_CMD && len == prefix_len + token_len && token_len >= 16 &&
        !memcmp(request + 1, prefix, prefix_len)) {
        uint8_t mismatch = 0;
        for (size_t i = 0; i < token_len; ++i) {
            mismatch |= request[1 + prefix_len + i] ^ key[i];
        }
        valid = mismatch == 0;
    }
    *length = rdk_reply(frame, request[len + 1], request + len + 2, valid ? "OK" : "ERR AUTH");
    return valid;
}

typedef struct {
    rdk_parser_t frame;
    int64_t last_byte;
} link_parser_t;

static bool parse_byte(link_parser_t *parser, uint8_t byte, int64_t now)
{
    if (now - parser->last_byte > 100000) {
        parser->frame = (rdk_parser_t){0};
    }
    parser->last_byte = now;
    return rdk_feed(&parser->frame, byte);
}


#include "esp_http_server.h"
#include "esp_partition.h"
static esp_err_t page_get(httpd_req_t *req) {
    const esp_partition_t *part=esp_partition_find_first(ESP_PARTITION_TYPE_DATA,0x40,"hub");
    uint32_t len=0;
    if(!part || esp_partition_read(part,0,&len,4)!=ESP_OK || len<100 || len>part->size-4)
        return httpd_resp_send_500(req);
    httpd_resp_set_type(req,"text/html; charset=utf-8");
    httpd_resp_set_hdr(req,"Content-Encoding","gzip");
    httpd_resp_set_hdr(req,"Cache-Control","no-cache");
    httpd_resp_set_hdr(req,"X-Frame-Options","DENY");
    char chunk[2048];
    for(uint32_t i=0;i<len;){
        size_t n=len-i>sizeof(chunk)?sizeof(chunk):len-i;
        if(esp_partition_read(part,4+i,chunk,n)!=ESP_OK || httpd_resp_send_chunk(req,chunk,n)!=ESP_OK) return ESP_FAIL;
        i+=n;
    }
    return httpd_resp_send_chunk(req,NULL,0);
}
static esp_err_t status_get(httpd_req_t *req){
    motor_sample_t s={0};
    xQueuePeek(motor_samples,&s,0);
    char json[192];
    snprintf(json,sizeof(json),"{\"hub\":1,\"ms\":%" PRId64 ",\"counts\":[%" PRId64 ",%" PRId64 ",%" PRId64 ",%" PRId64 "]}",
        esp_timer_get_time()/1000,s.count[0],s.count[1],s.count[2],s.count[3]);
    httpd_resp_set_type(req,"application/json");
    httpd_resp_set_hdr(req,"Cache-Control","no-store");
    return httpd_resp_sendstr(req,json);
}

typedef struct { uint32_t token; int64_t expires; char text[201]; } web_msg_t;
static QueueHandle_t web_in,web_out;
static esp_err_t lua_post(httpd_req_t *req){
    char origin[80], host[64], expected[80], key[25];
    if(!web_key[0] || httpd_req_get_hdr_value_str(req,"Host",host,sizeof(host))!=ESP_OK ||
       httpd_req_get_hdr_value_str(req,"Origin",origin,sizeof(origin))!=ESP_OK ||
       snprintf(expected,sizeof(expected),"http://%s",host)<0 || strcmp(expected,origin) ||
       httpd_req_get_hdr_value_str(req,"X-RDK-Key",key,sizeof(key))!=ESP_OK ||
       strcmp(key,web_key)) return httpd_resp_send_err(req,HTTPD_403_FORBIDDEN,"Chave inválida");
    static uint32_t seq;
    web_msg_t msg={.token=++seq};
    if(req->content_len<1 || req->content_len>196) return httpd_resp_send_err(req,HTTPD_400_BAD_REQUEST,"Invalid request");
    for(int off=0;off<req->content_len;){
        int n=httpd_req_recv(req,msg.text+off,req->content_len-off);
        if(n<=0) return ESP_FAIL;
        off+=n;
    }
    if(strlen(msg.text)!=req->content_len) return httpd_resp_send_err(req,HTTPD_400_BAD_REQUEST,"Invalid request");
    msg.expires=esp_timer_get_time()+200000;
    if(!xQueueSend(web_in,&msg,0)) return httpd_resp_send_500(req);
    while(xQueueReceive(web_out,&msg,pdMS_TO_TICKS(300))){
        if(msg.token!=seq) continue;
        httpd_resp_set_type(req,"text/plain; charset=utf-8");
        httpd_resp_set_hdr(req,"Cache-Control","no-store");
        return httpd_resp_sendstr(req,msg.text);
    }
    return httpd_resp_send_500(req);
}
static void start_http(void){
    load_web_key();
    web_in=xQueueCreate(1,sizeof(web_msg_t));
    web_out=xQueueCreate(1,sizeof(web_msg_t));
    if(!web_in || !web_out) return;
    httpd_config_t cfg=HTTPD_DEFAULT_CONFIG();
    cfg.stack_size=8192;
    cfg.max_open_sockets=3;
    cfg.lru_purge_enable=true;
    httpd_handle_t server=NULL;
    if(httpd_start(&server,&cfg)!=ESP_OK) return;
    httpd_uri_t page={.uri="/",.method=HTTP_GET,.handler=page_get};
    httpd_uri_t status={.uri="/hub/status",.method=HTTP_GET,.handler=status_get};
    httpd_uri_t lua={.uri="/hub/lua",.method=HTTP_POST,.handler=lua_post};
    httpd_register_uri_handler(server,&lua);
    httpd_register_uri_handler(server,&page);
    httpd_register_uri_handler(server,&status);
}
static void link_task(void *arg)
{
    (void)arg;
    if(wifi_link_start()==ESP_OK) start_http(); // USB remains usable if the network is unavailable.
    link_parser_t usb = {0}, network = {0};
    int fd = -1;
    bool authenticated = false;
    int64_t network_deadline = 0;
    const int stop[MOTOR_COUNT] = {0};

    while (true) {
        uint8_t bytes[128], reply[RDK_FRAME_MAX];
        const int received = serial_link_read(bytes, sizeof(bytes));
        int64_t now = esp_timer_get_time();
        if(web_id && (!rdk_lua_busy() || now>=web_deadline)){
            if(rdk_lua_busy()) rdk_lua_cancel();
            web_id=0;
        }
        web_msg_t msg;
        if(web_in && xQueueReceive(web_in,&msg,0)){
            char out[201];
            const char *result=(authenticated || now>=msg.expires) ? "ERR BUSY" :
                web_command(msg.text,out,sizeof(out));
            strlcpy(msg.text,result,sizeof(msg.text));
            xQueueOverwrite(web_out,&msg);
        }
        if (!authenticated) {
            for (int i = 0; i < received; ++i) {
                if (parse_byte(&usb, bytes[i], now)) {
                    serial_link_write(reply, respond(usb.frame.data, reply, false));
                }
            }
        }

        const int count = fd < 0 ? 0 : wifi_link_read(fd, bytes, sizeof(bytes));
        bool connected = fd >= 0 && count >= 0 && now < network_deadline;
        for (int i = 0; connected && i < count; ++i) {
            if (!parse_byte(&network, bytes[i], now)) {
                continue;
            }
            size_t length;
            if (!authenticated) {
                authenticated = network_auth(network.frame.data, reply, &length);
                connected = authenticated;
                if (authenticated) {
                    if (!execution_active() && !rdk_lua_busy()) update_raw(stop);
                    usb = (link_parser_t){0};
                }
            } else {
                length = respond(network.frame.data, reply, true);
            }
            connected = wifi_link_write(fd, reply, length) && connected;
            network_deadline = now + 500000;
        }
        if (fd >= 0 && !connected) {
            if (authenticated) {
                rdk_lua_network_lost();
                if (!execution_active() && !rdk_lua_busy()) update_raw(stop);
            }
            wifi_link_close(fd);
            authenticated = false;
            fd = -1;
        }
        const int incoming = wifi_link_poll();
        if (incoming >= 0) {
            if (fd >= 0) {
                wifi_link_close(incoming);
            } else {
                fd = incoming;
                network = (link_parser_t){0};
                network_deadline = esp_timer_get_time() + 1200000;
            }
        }
    }
}

void app_main(void)
{
    board_init();
    load_config();
    battery_init();
    ESP_ERROR_CHECK(serial_link_init());
    const uint8_t status[] = {0, 0, 12};
    board_set_rgb(status);
    motor_samples = xQueueCreate(1, sizeof(motor_sample_t));
    encoder_frames = xQueueCreate(1, sizeof(encoder_frame_t));
    imu_samples = xQueueCreate(1, sizeof(imu_sample_t));
    program_lock = xSemaphoreCreateMutex();
    ESP_ERROR_CHECK(motor_samples && encoder_frames && imu_samples && program_lock ? ESP_OK : ESP_ERR_NO_MEM);
    ESP_ERROR_CHECK(rdk_lua_init());
    ESP_ERROR_CHECK(xTaskCreatePinnedToCore(control_task, "motors", 4096, NULL, 8, NULL, 0) ==
                    pdPASS ? ESP_OK : ESP_ERR_NO_MEM);
    ESP_ERROR_CHECK(xTaskCreatePinnedToCore(encoder_task, "encoders", 3072, NULL, 9, NULL, 0) ==
                    pdPASS ? ESP_OK : ESP_ERR_NO_MEM);
    ESP_ERROR_CHECK(xTaskCreatePinnedToCore(imu_task, "mpu6050", 4096, NULL, 4, NULL, 0) ==
                    pdPASS ? ESP_OK : ESP_ERR_NO_MEM);
    ESP_ERROR_CHECK(xTaskCreatePinnedToCore(execution_task, "execution", 4096, NULL, 7, NULL, 0) ==
                    pdPASS ? ESP_OK : ESP_ERR_NO_MEM);
    ESP_ERROR_CHECK(xTaskCreatePinnedToCore(link_task, "rdk_link", 7168, NULL, 6, NULL, 1) ==
                    pdPASS ? ESP_OK : ESP_ERR_NO_MEM);
}
