#pragma once

#include "esp_err.h"
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

esp_err_t wifi_link_start(void);
int wifi_link_poll(void);
int wifi_link_read(int fd, uint8_t *bytes, size_t capacity);
bool wifi_link_write(int fd, const uint8_t *bytes, size_t length);
void wifi_link_close(int fd);
void wifi_link_status(char *out, size_t length);
const char *wifi_link_key(void);
void wifi_link_get_config(char *out, size_t length);
const char *wifi_link_set_config(const char *args);
const char *wifi_link_scan(int index, char *out, size_t length);
const char *controller_name_command(const char *command, char *out, size_t length);
