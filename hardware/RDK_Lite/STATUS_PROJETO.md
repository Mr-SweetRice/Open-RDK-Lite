# Open-RDK Lite — estado da PCB em 19/10/2026

[Revisão atual](verification/Correcao_Parcial_2026-10-19/RELATORIO.md). A PCB recebeu a correção da polaridade do XT30 J4 e o deslocamento de duas vias que estavam dentro de pads do módulo ESP32. DRC: 0 erros, 0 conexões abertas e 0 divergências com o esquemático; permanecem 100 avisos de serigrafia. ERC: 0 ocorrências.

**Não liberar para fabricação.** Permanecem três vias abertas dentro dos pads U9.34–36, o corredor USB sem referência GND contínua e a alimentação de 3,3 V sem comprovação térmica para 1 A. Os caminhos comuns de 5 V também precisam de reforço ou verificação térmica para 2,5 A totais nos servos mais até 1 A de lógica. Os 3 A dos motores são corrente máxima **de pico**, total do grupo; a chave de 6 A deve ser avaliada pela soma do pico de motor e da corrente de entrada do buck.

O USB continua ligado à linha de alimentação dos servos. O bloqueio de acionamento sem bateria será feito no firmware, conforme decisão do usuário; isso ainda não foi testado. Motores são alimentados pela bateria.

Abra `RDK_Lite.kicad_pro` no KiCad 9. Se a PCB anterior estiver aberta em memória, feche sem salvar e reabra o projeto, para não sobrescrever esta revisão. A PCB anterior foi preservada em `verification/Correcao_Parcial_2026-10-19/RDK_Lite_antes.kicad_pcb`. PDFs e relatórios anteriores são históricos.
