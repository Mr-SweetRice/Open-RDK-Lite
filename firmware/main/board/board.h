#pragma once

#include <stdbool.h>
#include <stdint.h>

#define MOTOR_COUNT 4

typedef struct {
    bool valid;
    int16_t accel[3];
    int16_t gyro[3];
} imu_sample_t;

void board_init(void);
void board_enable_motors(void);
void board_set_motor(unsigned motor, int power);
void board_brake_motor(unsigned motor);
int board_encoder(unsigned motor);
void board_read_imu(imu_sample_t *sample);
bool board_set_rgb(const uint8_t rgb[3]);
