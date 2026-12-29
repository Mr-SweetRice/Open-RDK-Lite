# Revisão da PCB salva — 19/10/2026

Arquivo analisado: `../../RDK_Lite.kicad_pcb` (SHA-256 `a939e727ba9cd3dc38c1c99b0c1121c7ab14f2538777b2bc3c519b6c9b7af5ab`). Esquemático: `../../RDK_Lite.kicad_sch`. KiCad 9.0.7. Esta revisão é estática; não houve ensaio elétrico, térmico, USB ou inspeção da peça física. O PCB e o esquemático não foram editados.

## Verificações atuais

| Verificação | Resultado |
|---|---:|
| ERC | 0 ocorrências |
| DRC geométrico/elétrico | 0 erros; 100 avisos de serigrafia |
| Conexões abertas | 0 |
| Paridade PCB/esquemático | 3 conflitos de rede, todos em J4/SW1 |
| Avisos de serigrafia | 59 sobreposições, 36 sobre cobre, 5 próximos da borda |
| Componentes | 107 |
| Zonas de cobre | 2, ambas GND, uma por face |
| Vias | 305 no total |

Saídas originais do KiCad: `drc.json` e `erc.json`. O relatório de correção de 03/10 registra um PCB de SHA-256 `91851b618bf85432664e29b4e09b7c54482e3de38b69ddacad55c132c078e372`, distinto do PCB atualmente salvo. Aquele relatório não valida o arquivo atual.

## Achados em ordem de prioridade

1. **Crítico — polaridade do XT30 J4 incompatível com o esquemático e o footprint.** No PCB, pad 1 em (184,3; 119,3 mm) está ligado a `Net-(J4-Pin_1)` e segue para SW1.2; pad 2 em (184,3; 124,3 mm) está ligado a GND. O esquemático atual exige pad 1 em GND e pad 2 no positivo da bateria. A marcação local do footprint põe `−` junto ao pad 1 e `+` junto ao pad 2; o [footprint oficial KiCad para XT30PW-M](https://github.com/KiCad/kicad-footprints/blob/master/Connector_AMASS.pretty/AMASS_XT30PW-M_1x02_P2.50mm_Horizontal.kicad_mod) usa a mesma associação. Se a peça e o cabo corresponderem a essa polaridade, a conexão da bateria fica invertida. Conferir a peça exata e corrigir redes, cobre e paridade antes de energizar ou fabricar.

2. **Alto — a versão salva perdeu os reforços de potência documentados em 03/10.** O PCB atual tem somente as duas zonas GND. A revisão corrigida registrava 21 zonas e 68 vias adicionais de potência/dissipação. No arquivo atual, `VBAT_SYSTEM` troca de face por uma única via 0,60/0,30 mm em (195,67; 115,136 mm); `5V_SERVO` tem uma via comum 0,60/0,30 mm em (200,94; 90,07 mm). `VM_MOTOR` tem um trecho comum de 0,50 mm por 5,94 mm, e `5V_SERVO` um tronco de 1,00 mm por 28,15 mm. A capacidade térmica desses caminhos não está demonstrada para as correntes simultâneas de motores e servos. Confirmar corrente de partida/travamento, carga contínua, cobre e limites térmicos; então dimensionar trilhas, planos, vias, diodos e chave. DRC sem erros não certifica corrente.

3. **Alto — USB alimenta fisicamente os conectores dos servos.** O caminho `VBUS_USB → D8 → F2 → 5V_SERVO` permanece conectado. A orientação de uso registrada em `../../STATUS_PROJETO.md` é USB sozinho para lógica, sem acionamento dos servos, mas não existe desligamento automático nessa rede. Com bateria ausente, o USB ainda coloca tensão nos pinos de alimentação dos servos. A exigência deve ser resolvida no hardware se for necessária separação elétrica; se for uma restrição operacional, ela precisa ser validada com os servos e a fonte USB usados.

4. **Alto — referência USB descontínua; 90 Ω não demonstrados.** D+ e D− têm duas vias de sinal cada. Pela amostragem dos centros dos segmentos a cada cerca de 0,025 mm, há GND preenchido na face oposta em aproximadamente 49,47% de D+ e 58,09% de D−; foram encontrados trechos isolados sem essa referência de até 2,02 e 2,57 mm. Essas frações não são medidas de impedância. A [orientação de layout da Espressif para ESP32-S3](https://docs.espressif.com/projects/esp-hardware-design-guidelines/en/latest/esp32s3/pcb-layout-design.html#usb) pede referência contínua, retorno GND nas transições e impedância diferencial de 90 Ω ±10%. Reservar um corredor com GND contínuo, calcular a geometria com o empilhamento da fábrica e testar USB no protótipo.

5. **Médio — dissipação e desacoplamento ainda não validados.** Não há zona de cobre 3V3 dedicada à aba de U8/AMS1117 no arquivo atual. A temperatura depende da corrente de 3V3 e da entrada real. C103 fica a 21,95 mm do pad de alimentação correspondente em D3; C72/C77 ficam a 6,86/7,36 mm dos pinos VM das pontes U10/U11. Conferir malhas de alimentação/retorno e ripple em carga, aproximando capacitores críticos se o posicionamento puder mudar.

6. **Médio — serigrafia precisa de limpeza.** Os 100 avisos podem gerar referências ilegíveis ou cortadas. Eles não explicam as falhas elétricas acima, mas devem ser eliminados antes dos arquivos de fabricação.

## Decisão

**Não liberar este arquivo para fabricação ou energização com bateria.** Corrigir primeiro J4 e sincronizar PCB/esquemático; depois redimensionar/verificar potência, resolver a política elétrica dos servos no USB, revisar o par USB e executar DRC/ERC novamente. A validação final exige conferência da peça física e testes de tensão, corrente, temperatura e comunicação sob carga.
