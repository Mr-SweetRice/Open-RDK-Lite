#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum { RDK_MAX_PAYLOAD = 200, RDK_FRAME_MAX = 209 };
enum { RDK_CMD = 1, RDK_TEST = 2, RDK_TELEMETRY = 3, RDK_CONTROL = 4 };

typedef struct {
    uint8_t data[RDK_MAX_PAYLOAD + 5];
    size_t used;
    size_t expected;
    unsigned sync_matched;
} rdk_parser_t;

bool rdk_feed(rdk_parser_t *parser, uint8_t byte);
size_t rdk_reply(uint8_t *frame, uint8_t type, const uint8_t seq[3], const char *text);
size_t rdk_discovery_reply(uint8_t *frame, uint8_t command);
bool rdk_read_ints(const char *text, int *values, size_t count, int min, int max);
