# Arquitetura do Open-RDK Lite

O Hub prepara o projeto e exibe a telemetria. O firmware roda o Lua e fecha as malhas dos motores no ESP32-S3. A ponte local traduz as requisições do navegador para o protocolo da placa.

```mermaid
flowchart LR
    CAD[Modelagem 3D] --> STL[STL e projeto JSON]
    CAD -->|Geometria das rodas| Hub[Hub Web]
    Hub <-->|Comandos e telemetria HTTP local| Bridge[Ponte Node.js no Vite]
    Hub <-->|Web Serial| Link[Comunicação no ESP32-S3]
    Bridge <-->|Descoberta UDP e sessão TCP| Link
    Link <-->|Programa e estado| VM[VM Lua]
    VM <-->|Lotes e resultados| Control[Controle de motores]
    Link <-->|Ajuste e telemetria| Control
    Control <-->|PWM e encoders| Board[Placa e motores]
    VM <-->|Programas salvos| Storage[NVS Lua]
```

## Hub e ponte local

| Módulo | Responsabilidade |
| --- | --- |
| [`web/src/modeling`](../web/src/modeling) | Mantém a grade e o histórico, valida o JSON, exporta STL e calcula a geometria de tração. |
| [`web/src/robot`](../web/src/robot) | Converte blocos em Lua e apresenta programação, configuração USB, ajuste e odometria. |
| [`web/shared/robotGeometry.json`](../web/shared/robotGeometry.json) | Centraliza os parâmetros de geometria compartilhados entre o navegador e o Node.js. |
| [`web/server`](../web/server) | Atende `/api/rdk/` em loopback. Localiza o ESP32 por UDP 42193 e usa TCP autenticado em 42192 para telemetria, programas e ajustes. |

A ponte mantém uma sessão de controle conforme a operação em curso. A chave de vinculação chega por USB e fica em `web/.rdk-device-key`, ignorada pelo Git. O HTML embute o editor e os ativos necessários para trabalhar offline. A ponte roda com `npm run dev` ou `npm run preview` na pasta `web`.

## Firmware ESP-IDF

| Módulo | Responsabilidade |
| --- | --- |
| [`main.c`](../firmware/main/main.c) | Inicia as tarefas, coordena a leitura dos encoders, a execução de movimentos e a distribuição de comandos. |
| [`board/`](../firmware/main/board) | Abstrai PWM, freio, encoders, IMU, LED e ADC da bateria. O GPIO19 fica reservado ao USB nativo nessa variante. |
| [`control/`](../firmware/main/control) | Implementa PID, filtros, validação dos perfis e cálculo do limite de velocidade por erro de posição. |
| [`link/`](../firmware/main/link) | Implementa o enquadramento Open-RDK, USB nativo ou UART0 e a comunicação Wi-Fi. |
| [`lua/`](../firmware/main/lua) | Mantém a VM, a biblioteca de programas e a API `robo` que envia movimentos à tarefa de execução. |

No núcleo 0, `encoders` lê os quatro canais a 500 Hz e publica a amostra mais recente em uma fila. `motors` coordena o controle a 100, 125, 250 ou 500 Hz. `execution` acompanha os alvos e a VM Lua roda em uma tarefa de prioridade menor. No núcleo 1, `rdk_link` atende USB e a sessão Wi-Fi. Os prazos de controle e o cancelamento por perda de sessão são aplicados no firmware.

As partições NVS guardam rede e calibração separadamente da biblioteca Lua. A partição `lua` oferece oito espaços de programa com até 16 KiB por código-fonte. O firmware lê configurações de calibração de versões anteriores e o Hub reabre os esquemas JSON de 1 a 5. [Tabela de partições](../firmware/partitions.csv)

## Verificação

As duas variantes de firmware são selecionadas no `menuconfig` em **Open-RDK Lite**. Os testes do Hub cobrem geometria, importação e exportação, programação e a UI em Chrome. A suíte da ponte simula respostas da placa para verificar o fluxo de comandos e a telemetria. Os ensaios com motores, controle e desempenho do ESP32 estão no relatório de bancada. [Comandos de validação](../README.md#validação-local) · [Relatório de recursos](relatorio-recursos.md)
