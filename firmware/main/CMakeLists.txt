idf_component_register(
    SRCS "main.c"
         "board/board.c" "board/battery.c"
         "control/tuning.c"
         "link/protocol.c" "link/serial_link.c" "link/wifi_link.c"
         "lua/lua_runtime.c"
    PRIV_INCLUDE_DIRS "board" "control" "link" "lua"
    PRIV_REQUIRES esp_http_server esp_partition esp_driver_gpio esp_driver_i2c esp_driver_ledc esp_driver_pcnt
                  esp_driver_rmt esp_driver_uart esp_driver_usb_serial_jtag
                  esp_timer nvs_flash esp_adc esp_wifi esp_netif esp_event lwip lua)
