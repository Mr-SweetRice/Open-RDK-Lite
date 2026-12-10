#pragma once

#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"

esp_err_t serial_link_init(void);
int serial_link_read(uint8_t *data, size_t len);
void serial_link_write(const uint8_t *data, size_t len);
