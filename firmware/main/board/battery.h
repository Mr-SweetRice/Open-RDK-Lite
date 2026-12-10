#pragma once

void battery_init(void);
void battery_poll(void);
// Returns the latest reading in millivolts or -1 when unavailable.
int battery_read_mv(void);
