#include "battery.h"

#include "sdkconfig.h"

#if CONFIG_RDK_UART_BRIDGE
#include <stdatomic.h>

#include "esp_adc/adc_oneshot.h"
#include "esp_adc/adc_cali_scheme.h"

// GPIO19 is ADC2_CH8. It is reserved for USB D- in the native USB build.
static const adc_channel_t battery_channel = ADC_CHANNEL_8;
static adc_oneshot_unit_handle_t battery_adc;
static adc_cali_handle_t battery_cal;
static atomic_int battery_mv = -1;
#endif

void battery_init(void)
{
#if CONFIG_RDK_UART_BRIDGE
    const adc_oneshot_unit_init_cfg_t unit = {.unit_id = ADC_UNIT_2};
    const adc_oneshot_chan_cfg_t channel = {
        .atten = ADC_ATTEN_DB_12, .bitwidth = ADC_BITWIDTH_DEFAULT,
    };
    const adc_cali_curve_fitting_config_t calibration = {
        .unit_id = ADC_UNIT_2, .chan = battery_channel,
        .atten = ADC_ATTEN_DB_12, .bitwidth = ADC_BITWIDTH_DEFAULT,
    };
    if (adc_oneshot_new_unit(&unit, &battery_adc) == ESP_OK &&
        adc_oneshot_config_channel(battery_adc, battery_channel, &channel) == ESP_OK) {
        adc_cali_create_scheme_curve_fitting(&calibration, &battery_cal);
    }
#endif
}

void battery_poll(void)
{
#if CONFIG_RDK_UART_BRIDGE
    if (!battery_cal) {
        return;
    }
    int sum = 0;
    for (int i = 0; i < 8; ++i) {
        int raw, pin_mv;
        if (adc_oneshot_read(battery_adc, battery_channel, &raw) != ESP_OK ||
            adc_cali_raw_to_voltage(battery_cal, raw, &pin_mv) != ESP_OK) {
            atomic_store(&battery_mv, -1);
            return;
        }
        sum += pin_mv;
    }
    // The module (30k/7.5k) plus two external 10k resistors attenuates 13:1.
    const int measured = (13 * sum + 4) / 8;
    const int previous = atomic_load(&battery_mv);
    atomic_store(&battery_mv, previous < 0 ? measured : (3 * previous + measured + 2) / 4);
#endif
}

int battery_read_mv(void)
{
#if CONFIG_RDK_UART_BRIDGE
    return atomic_load(&battery_mv);
#else
    return -1;
#endif
}
