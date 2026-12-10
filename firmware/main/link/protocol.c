#include "protocol.h"

#include <errno.h>
#include <stdlib.h>
#include <string.h>

static const uint8_t sync[] = {0xaa, 0x55, 0xaa, 0x55};

bool rdk_feed(rdk_parser_t *parser, uint8_t byte)
{
    if (parser->sync_matched < sizeof(sync)) {
        if (byte == sync[parser->sync_matched]) {
            ++parser->sync_matched;
        } else {
            parser->sync_matched = byte == sync[0];
        }
        return false;
    }

    if (parser->used == 0) {
        if (byte > RDK_MAX_PAYLOAD) {
            parser->sync_matched = byte == sync[0];
            return false;
        }
        parser->expected = byte == 0 ? 2 : byte + 5;
    }
    parser->data[parser->used++] = byte;
    if (parser->used < parser->expected) {
        return false;
    }
    parser->used = 0;
    parser->sync_matched = 0;
    return true;
}

size_t rdk_reply(uint8_t *frame, uint8_t type, const uint8_t seq[3], const char *text)
{
    const size_t len = strlen(text);
    if (len == 0 || len > RDK_MAX_PAYLOAD) {
        return 0;
    }
    memcpy(frame, sync, sizeof(sync));
    frame[4] = (uint8_t)len;
    memcpy(frame + 5, text, len);
    frame[5 + len] = type;
    memcpy(frame + 6 + len, seq, 3);
    return len + 9;
}

size_t rdk_discovery_reply(uint8_t *frame, uint8_t command)
{
    static const char name[] = "traction_module";
    if (command != 0x01 && command != 0x04) {
        return 0;
    }
    memcpy(frame, sync, sizeof(sync));
    frame[4] = 0x11;
    if (command == 0x01) {
        frame[5] = 0x06;
        return 6;
    }
    frame[5] = 0x05;
    frame[6] = sizeof(name) - 1;
    memcpy(frame + 7, name, sizeof(name) - 1);
    return 7 + sizeof(name) - 1;
}

bool rdk_read_ints(const char *text, int *values, size_t count, int min, int max)
{
    for (size_t i = 0; i < count; ++i) {
        while (*text == ' ') {
            ++text;
        }
        if (!(*text == '+' || *text == '-' || (*text >= '0' && *text <= '9'))) {
            return false;
        }
        char *end;
        errno = 0;
        const long value = strtol(text, &end, 10);
        if (end == text || errno == ERANGE || value < min || value > max) {
            return false;
        }
        values[i] = (int)value;
        text = end;
        if (i + 1 < count && *text != ' ') {
            return false;
        }
    }
    while (*text == ' ') {
        ++text;
    }
    return *text == '\0';
}
