# Firmware e limites - Rev. L

## Medição da bateria

GPIO3, ADC1 canal 2, entrada analógica sem pull-up/down. Divisor R128=100k e R129=47k (1%); C104=100n para GND. Ler após a chave geral: Vpack aproximada = Vadc calibrada × 147/47. A queda na chave faz parte da diferença em relação ao terminal da bateria; o divisor fica antes do fusível dos motores.

Usar a maior atenuação ADC suportada pelo ESP-IDF para ESP32-S3 (ADC_ATTEN_DB_12 nas versões atuais; nome histórico 11 dB), calibração disponível e média de múltiplas amostras. Não usar apenas 3,3 V / 4095 como calibração. Aguardar pelo menos 20 ms após estabilização da alimentação antes de considerar a primeira medida válida. Ajustar ganho com multímetro.

Constante RC nominal: (100k || 47k) × 100n = 3,20 ms. Corrente do divisor em 8,4 V: 57,14 uA. Saída nominal 2,686 V; pior caso com resistores 1%: 2,723 V a 8,4 V. Limites válidos para pack 2S de 4,2 V por célula, não para outras químicas/tensões.

GPIO3 também tem função de strapping JTAG. Preservar a configuração de eFuses de fábrica: não habilitar seleção JTAG por GPIO3 sem revisar o uso analógico. GPIO0/45/46 não foram remapeados.

## Bloqueio dos motores

Tensão de bloqueio e de rearme PENDENTES da bateria escolhida. Usar filtragem, tempo mínimo de persistência e histerese; não reativar motores automaticamente durante queda/recuperação rápida de tensão. Começar com os oito sinais IN1/IN2 em LOW e manter motores bloqueados até obter medida válida. Quando a bateria estiver baixa, escrever LOW em todas essas entradas e impedir novos comandos de movimento. Isso deixa as pontes em coast; não oferece frenagem ativa. nSLEEP continua seguindo ESP_EN.

Esta revisão não inclui firmware implementado. A leitura detecta tensão total do pack, não subtensão individual de célula. Parar motores não desliga ESP32, sensores ou servos; a chave desliga o caminho da bateria, mas a USB pode manter lógica e servos ligados. Não existe mais BMS, balanceamento ou carregador na placa.

## Funções preservadas

Quatro encoders de 3,3 V com resistores nos módulos. Corrigido na revisão N: A/B independentes diretamente no ESP32, sem passivos de sinal na controladora; condicionamento na placa do motor. Seis SG90 com PWM direto de 3,3 V: inicializar níveis cedo e confirmar o lote. I²C externo: selecionar preferencialmente um canal TCA9548A por vez; módulos com pull-ups de 3,3 V. TCA 0x70, IMU 0x6A; OLED depende do módulo.

USB-C nativa é conectada à lógica e aos servos sem bateria, sujeita à queda de D8 e à margem de dropout do AMS1117. Não há PD, carga de bateria, detecção Rp nem bloqueio de servos por fonte. Inicializar motores em LOW; ADC próximo de zero sem bateria/chave OFF deve manter motores bloqueados.

Referências: [GPIO/ADC ESP32-S3](https://docs.espressif.com/projects/esp-idf/en/v5.0/esp32s3/api-reference/peripherals/gpio.html), [seleção JTAG](https://docs.espressif.com/projects/esp-idf/en/v5.0/esp32s3/api-guides/jtag-debugging/configure-other-jtag.html).

## Alimentação da revisão G

O buck de 5 V parte sozinho ao ligar a chave geral (EN com pull-up interno, intencionalmente aberto). AMS1117-3.3 alimenta a lógica a partir dos 5 V; nenhum comando de firmware é necessário para habilitar as fontes. O orçamento de 5 V é compartilhado com a corrente de 3,3 V. Testar brownout do ESP32 sob partidas simultâneas dos servos e caracterizar corrente máxima sustentável; não há limitação individual de servos no esquema.

SW1 não corta a alimentação USB. D8/D9 fazem OR de fontes, sem controle do ESP32 e sem limitação eletrônica comum. Fusíveis: 6 A exclusivo dos motores; 5 A comum para todas as cargas de 5 V/3,3 V.

## I²C único e PWM - revisão H

Configurar apenas um barramento principal, SDA GPIO1 e SCL GPIO2. Migrar as transações antes feitas por GPIO39/40 para esse barramento. Compartilhar o mesmo mutex entre os drivers IMU/OLED/TCA/sensores; manter seleção de canal e transação do sensor na mesma região protegida. Começar em 100 kHz; aumentar só após verificar tempos de subida, cabo, capacitância e pull-ups dos módulos.

TCA9548A em 0x70, IMU em 0x6A e OLED conforme o módulo adquirido (usual 0x3C ou 0x3D). Nenhum sensor externo pode repetir esses endereços. Selecionar somente um canal externo por vez; escrever 0 no registro de controle do TCA para desconectar todos antes de varredura/diagnóstico dos dispositivos principais. Seleção de canal não resolve conflito com dispositivo no barramento principal.

Servos 1..6: GPIO35/36/37/38/39/40; conectores J14/J15/J16/J17/J29/J30. Reservar seis canais LEDC independentes, compartilhando um timer de cerca de 50 Hz. Definir e calibrar pulsos conforme os SG90 adquiridos; iniciar PWM em estado conhecido. Não usar os mesmos seis canais LEDC para motores ou buzzer. Planejar PWM das pontes H pelo periférico MCPWM; buzzer pode usar outro canal/timer LEDC. Nenhum firmware foi implementado nesta tarefa.

Sem PCA9685 e sem limitação individual por fonte. A capacidade real depende de USB/buck, diodos, fusível e temperatura. As proteções físicas do circuito continuam ativas.


Botões: GPIO41/42/47/48 ligados diretamente por SW4–SW7 a GND. Habilitar pull-ups internos e debounce por firmware. Sem C98–C101 ou R114–R117. C69 no EN mantido para partida/reset. nFAULT das pontes H, PG do buck e INT da IMU não são expostos em conectores nem lidos pelo ESP32 nesta revisão. Buck ajustado para 5,52 V nominais antes de D9, aproximadamente 5 V depois. USB não compensado; consultar REVISAO_DE_ENGENHARIA.md.


RGB revisão L: WS2812B-V6 em 3V3, sem conversor de nível. Usar o GPIO existente RGB_DATA, 24 bits na ordem GRB, bit mais significativo primeiro, transmissão nominal 800 kbit/s e intervalo de reset maior que 280 us. Inicializar saída em LOW; R119 mantém pull-down físico. Corrente do RGB agora pertence ao orçamento do AMS1117/3V3.


Revisão M: SW1 deslizante direta na PCB, nominal 6 A DC. Orçamento total da bateria deve incluir motores e entrada do buck. O ADC mede tensão, não corrente; firmware atual não garante limitar corrente total a 6 A. F1 de 6 A permanece exclusivo dos motores.


Encoders — revisão N: configurar entradas de 3,3 V. Motor 1: A GPIO12, B GPIO13; motor 2: A GPIO14, B GPIO15; motor 3: A GPIO16, B GPIO17; motor 4: A GPIO18, B GPIO21. Alimentação dos encoders no pino 2 e GND no pino 5 dos conectores; sinais A/B nos pinos 3/4.
