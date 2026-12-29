# Mapa de GPIOs - ESP32-S3-WROOM-1-N8R2

| GPIO | Sinal | Observação |
|---:|---|---|
| 0 | BOOT_N | Botão BOOT; strapping |
| 1 | I2C_SDA |  |
| 2 | I2C_SCL |  |
| 3 | VBAT_ADC | ADC1_CH2; divisor 100k/47k; sem pull-up/down |
| 4 | M1_IN1 |  |
| 5 | M1_IN2 |  |
| 6 | M2_IN1 |  |
| 7 | M2_IN2 |  |
| 8 | M3_IN1 |  |
| 9 | M3_IN2 |  |
| 10 | M4_IN1 |  |
| 11 | M4_IN2 |  |
| 12 | ENC1_A |  |
| 13 | ENC1_B |  |
| 14 | ENC2_A |  |
| 15 | ENC2_B |  |
| 16 | ENC3_A |  |
| 17 | ENC3_B |  |
| 18 | ENC4_A |  |
| 19 | USB_DM | USB nativo |
| 20 | USB_DP | USB nativo |
| 21 | ENC4_B |  |
| 35 | SERVO1_PWM | Disponível apenas na variante de PSRAM Quad escolhida |
| 36 | SERVO2_PWM | Disponível apenas na variante de PSRAM Quad escolhida |
| 37 | SERVO3_PWM | Disponível apenas na variante de PSRAM Quad escolhida |
| 38 | SERVO4_PWM |  |
| 39 | SERVO5_PWM |  |
| 40 | SERVO6_PWM |  |
| 41 | BTN1 |  |
| 42 | BTN2 |  |
| 43 | RGB_DATA | UART0 TX durante boot; pode pulsar RGB |
| 44 | BUZZER_PWM |  |
| 45 | GPIO45_STRAP | Header; strapping |
| 46 | GPIO46_STRAP | Header; strapping; somente entrada |
| 47 | BTN3 |  |
| 48 | BTN4 |  |

O header J28 contém: 1 GND, 2 3V3, 3 5V, 4 não conectado, 5 GPIO45 e 6 GPIO46. GPIO3 reservado ao ADC. GPIO45/46 mantêm restrições de strapping; GPIO46 somente entrada.

Revisão H: um único barramento I²C principal em GPIO1/2 atende IMU, OLED e entrada do TCA9548A. GPIO39 e GPIO40 agora controlam os servos 5 e 6 nos conectores J29 e J30. Os seis servos usam GPIO35..40, PWM nativo de 3,3 V. Não foi incluído PCA9685.

R94/R95 são o único par de pull-ups do barramento principal na placa. Oito canais do TCA preservados; sensores externos não podem repetir os endereços dos dispositivos no barramento principal: 0x70, 0x6A e o endereço escolhido para o OLED.
