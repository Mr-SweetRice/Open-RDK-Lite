# Contexto do projeto — Open-RDK Lite

Atualizado em **28/12/2026**, na integração do projeto eletrônico ao repositório `Mr-SweetRice/Open-RDK-Lite`. A base de software consultada foi o commit `61cccca85393f963909380f9f4663cbbfb5ab6dc`; a placa corresponde à correção parcial documentada em 19/10/2026. Este arquivo orienta a continuidade do trabalho e deve acompanhar mudanças de hardware, firmware e interfaces.

## Objetivo e organização

Kit de robótica com controladora ESP32-S3, quatro motores DC com encoders, interfaces para sensores e servos, firmware de controle e Hub local para modelagem 3D e programação em blocos/Lua.

| Área | Fonte principal |
| --- | --- |
| Hardware editável | [hardware/RDK_Lite/RDK_Lite.kicad_pro](hardware/RDK_Lite/RDK_Lite.kicad_pro), KiCad 9; [guia de abertura](hardware/README.md). |
| PCB e esquemático | `hardware/RDK_Lite/RDK_Lite.kicad_pcb` e `RDK_Lite.kicad_sch`, com folhas hierárquicas na mesma pasta. |
| BOM e GPIO | [BOM.csv](hardware/RDK_Lite/docs/BOM.csv), [componentes.json](hardware/RDK_Lite/docs/componentes.json), [MAPA_GPIO.md](hardware/RDK_Lite/docs/MAPA_GPIO.md). |
| Firmware | [firmware/](firmware/), ESP-IDF 5.3, controle de motores, encoders, USB/UART, Wi-Fi e VM Lua. |
| Interface e ponte local | [web/](web/), React/TypeScript/Vite, modelagem 3D, programação e ajuste dos motores. |
| Clientes de referência | [panel/](panel/) em Rust e [examples/](examples/) em Python. |
| Arquitetura e bancada de software | [docs/arquitetura.md](docs/arquitetura.md) e [docs/relatorio-recursos.md](docs/relatorio-recursos.md). |

O firmware existente foi desenvolvido para uma montagem baseada em DevKit. Sua existência e seus ensaios não comprovam compatibilidade com a PCB importada. Os documentos históricos do hardware que dizem “firmware não implementado” descrevem a situação daquela revisão; não significam ausência de firmware no repositório atual.

## Arquitetura da placa

- **MCU:** ESP32-S3-WROOM-1-N8R2; preservar a variante escolhida, pois a utilização de GPIO35–37 depende dela.
- **Motores:** dois DRV8833, quatro canais; encoders A/B de 3,3 V diretamente no ESP32. Pull-ups e condicionamento ficam nos módulos dos motores.
- **Servos:** seis saídas, PWM direto em GPIO35–40. Não há PCA9685.
- **Sensores:** I²C principal GPIO1/2, IMU LSM6DS3TR-C em 0x6A, OLED e TCA9548A em 0x70 com oito canais externos.
- **Interface:** quatro botões GPIO41/42/47/48, RGB WS2812B-V6 em GPIO43, buzzer em GPIO44 e USB nativa em GPIO19/20.
- **Bateria:** pack 2S, XT30 J4 e chave SW1. Motores pelo ramo da bateria com F1; buck TPS56637 ajustado para 5,52 V nominais antes do diodo D9.
- **Alimentação comum:** USB por D8 e buck por D9 formam OR de fontes; F2 alimenta a rede `5V_SERVO`, que também chega ao AMS1117-3.3 da lógica. A chave da bateria não desliga a alimentação USB. A placa não inclui carregador, BMS ou balanceador.
- **Medição de bateria:** GPIO3/ADC1, divisor 100 kΩ/47 kΩ e capacitor de 100 nF. A escala nominal é 147/47; requer calibração.

Pinagem dos conectores de motor J9/J10/J12/J13: 1 motor A, 2 alimentação 3V3, 3 encoder A, 4 encoder B, 5 GND, 6 motor B. A polaridade corrigida do XT30 é **J4.1 = GND, J4.2 = positivo**.

## Estado e pendências do hardware

**A PCB não está liberada para fabricação.** A revisão de 19/10/2026 corrigiu o XT30 e deslocou duas vias do ESP32. A [verificação da publicação](hardware/RDK_Lite/verification/Publicacao_2026-12-28/RELATORIO.md) reproduziu ERC sem ocorrências, DRC com zero erros, zero conexões abertas, zero divergências com o esquemático e 100 avisos de serigrafia.

Permanecem as pendências registradas na [revisão técnica](hardware/RDK_Lite/verification/Correcao_Parcial_2026-10-19/RELATORIO.md):

1. Resolver referência GND e geometria do par USB com o empilhamento real da fabricante.
2. Resolver as três vias abertas nos pads U9.34–36 por reroteamento ou processo de fabricação adequado.
3. Validar ou revisar o AMS1117 e o cobre para a meta de 1 A em 3V3; validar os caminhos comuns de 5 V para servos e lógica.
4. Validar a soma de correntes na chave de 6 A, incluindo o buck e os motores. Os 3 A dos motores representam pico total do grupo; os 2,5 A dos servos são totais do grupo, não por saída.
5. Implementar e testar o bloqueio de acionamento dos servos sem bateria, decisão já registrada no projeto. A alimentação dos servos pelo USB permanece fisicamente conectada.
6. Corrigir avisos de serigrafia e executar ensaios de USB, temperatura, tensão e cargas simultâneas antes de liberar uma revisão.

## Diferenças entre PCB e firmware atual

Conferência da base importada em [board.c](firmware/main/board/board.c), [battery.c](firmware/main/board/battery.c) e [Kconfig.projbuild](firmware/main/Kconfig.projbuild):

| Função | Firmware da montagem DevKit | PCB KiCad importada |
| --- | --- | --- |
| Motor 4 IN1/IN2 | GPIO14/15 | GPIO10/11 |
| Encoder do motor 2 A/B | GPIO10/11 | GPIO14/15 |
| nSLEEP das pontes | GPIO47 | Ligado a ESP_EN; GPIO47 é BTN3 |
| RGB | GPIO38 por padrão; configuração admite 38–42 ou 48 | GPIO43, WS2812B-V6; exige ajuste da configuração e validação do protocolo |
| IMU | MPU6050, 0x68/0x69 | LSM6DS3TR-C, 0x6A; requer outro driver |
| ADC da bateria | GPIO19/ADC2 e escala 13:1 somente na variante UART | GPIO3/ADC1, escala 147/47 |
| USB/UART | USB nativa ou ponte UART em GPIO43/44 | USB nativa; GPIO43/44 usados por RGB/buzzer |
| PWM | Oito canais LEDC para motores | Deve acomodar também seis servos e buzzer; revisar alocação de periféricos |

Não gravar a configuração DevKit nesta PCB presumindo equivalência. Criar uma configuração de placa explícita, conferir inicialização e estados de saída, adaptar periféricos e testar o bloqueio por bateria. A importação não altera o firmware nem declara essa integração concluída.

## Fontes de verdade e continuidade

Para estado atual, usar os arquivos nativos do KiCad e a [revisão de 19/10/2026](hardware/RDK_Lite/verification/Correcao_Parcial_2026-10-19/RELATORIO.md). Relatórios RevK/RevL/RevM/RevN, propostas e revisões anteriores são históricos, mesmo quando descrevem roteamento pendente ou falhas posteriormente corrigidas. Não usar PDFs antigos como fonte de reconstrução da placa.

As bibliotecas acompanham o projeto. Não substituir automaticamente footprints ou modelos por versões globais sem revisar pads, transformações e licenças. Os scripts de geração são legados e podem sobrescrever o desenho atual; `verify_project.py` ainda contém expectativas anteriores à correção do XT30. Para a revisão publicada, executar primeiro DRC/ERC nativos conforme [hardware/README.md](hardware/README.md).

Ao modificar a placa, registrar revisão, decisão e motivo; atualizar BOM/GPIO e este contexto quando aplicável; repetir DRC/ERC e revisar compatibilidade com firmware. A publicação inicial ajustou apenas o caminho de plotagem para `Output`, sem alterar circuito, posicionamento ou trilhas.

## Licenças

- **Hardware original e documentação técnica sob `hardware/`:** [CERN-OHL-P-2.0](hardware/LICENSE), com escopo em [hardware/NOTICE](hardware/NOTICE).
- **Software, firmware, scripts de automação/auditoria e documentação geral original:** [Apache-2.0](LICENSE).
- **Terceiros:** licenças próprias mantidas em [NOTICE](NOTICE) e [hardware/THIRD_PARTY.md](hardware/THIRD_PARTY.md), incluindo bibliotecas KiCad, modelos StepUp e modelo USB-C Keebio.

Fonte oficial da licença de hardware: [CERN Open Hardware Licence](https://cern-ohl.web.cern.ch/). Não aplicar a licença do projeto aos materiais de terceiros.
