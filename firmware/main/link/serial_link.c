#include "serial_link.h"

#include "freertos/FreeRTOS.h"
#include "sdkconfig.h"

#if CONFIG_RDK_NATIVE_USB
#include "driver/usb_serial_jtag.h"
#else
#include "driver/uart.h"
#endif

esp_err_t serial_link_init(void)
{
#if CONFIG_RDK_NATIVE_USB
    const usb_serial_jtag_driver_config_t usb = {.rx_buffer_size = 1024, .tx_buffer_size = 1024};
    return usb_serial_jtag_driver_install(&usb);
#else
    const uart_config_t uart = {
        .baud_rate = 512000,
        .data_bits = UART_DATA_8_BITS,
        .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
        .source_clk = UART_SCLK_DEFAULT,
    };
    ESP_ERROR_CHECK(uart_param_config(UART_NUM_0, &uart));
    ESP_ERROR_CHECK(uart_set_pin(UART_NUM_0, 43, 44, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE));
    return uart_driver_install(UART_NUM_0, 1024, 0, 0, NULL, 0);
#endif
}

int serial_link_read(uint8_t *data, size_t len)
{
#if CONFIG_RDK_NATIVE_USB
    return usb_serial_jtag_read_bytes(data, len, pdMS_TO_TICKS(10));
#else
    return uart_read_bytes(UART_NUM_0, data, len, pdMS_TO_TICKS(10));
#endif
}

void serial_link_write(const uint8_t *data, size_t len)
{
    if (len == 0) {
        return;
    }
#if CONFIG_RDK_NATIVE_USB
    usb_serial_jtag_write_bytes(data, len, pdMS_TO_TICKS(10));
#else
    uart_write_bytes(UART_NUM_0, data, len);
#endif
}
