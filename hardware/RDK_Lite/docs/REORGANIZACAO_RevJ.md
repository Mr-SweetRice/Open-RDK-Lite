# Reorganização do esquemático — revisão J

O projeto foi reorganizado em 15 pranchas de circuitos e uma prancha de índice. As conexões dentro de uma prancha são fios; há somente uma porta global por sinal que se comunica com outras pranchas. Não há labels locais nem portas duplicadas para substituir fios na mesma folha. GND e alimentações também são ligados por fios dentro da folha.

O expansor TCA9548A, C84/C85, R94/R95 e J18–J25 agora estão juntos em 10_Expansor_I2C. A entrada da bateria, chave, fusível dos motores e divisor ADC estão em 02_Bateria. BOOT, RESET e expansão GPIO acompanham o ESP32. Botões, RGB e buzzer passaram a ter pranchas próprias. As fontes, seletor de alimentação, pontes H, seis servos, IMU/OLED e indicadores também estão agrupados por circuito.

## Verificação

Comparação dos netlists nativos antes/depois: os 465 pares referência/pino pertencem exatamente aos mesmos grupos de conexão. Os 133 componentes físicos, seus UUIDs, valores, footprints, propriedades e estados de montagem foram preservados. Foram conferidas 457 conexões, excluindo pinos NC. As redes internas passam a receber nomes automáticos do KiCad por não terem labels; isso não muda a conectividade. Os scripts de auditoria consideram essa equivalência.

ERC: zero erros e oito avisos preexistentes de GPIOs dos encoders conectados a 3V3. Esta revisão é gráfica: essas ligações foram preservadas, não corrigidas nem aprovadas eletricamente. O arquivo atual já não continha J7 nem os oito resistores dos encoders; a BOM foi reconciliada com esse estado nativo. Nenhum componente foi removido durante a reorganização.

PDF exportado pelo KiCad e páginas renderizadas para revisão visual. Resultado: RDK_Lite_Esquematico_RevJ.pdf. Relatórios: verification/LAYOUT_VALIDATION.json, verification/AUDIT.json e verification/ERC.json.

## Pranchas

| Arquivo | Símbolos (inclui flags) | Fios | Portas entre folhas |
|---|---:|---:|---:|
| 08_Motores.kicad_sch | 11 | 81 | 8 |
| 03_Buck_5V.kicad_sch | 17 | 73 | 4 |
| 09_Servos.kicad_sch | 6 | 43 | 8 |
| 13_RGB.kicad_sch | 6 | 37 | 3 |
| 12_Botoes.kicad_sch | 8 | 34 | 5 |
| 04_Seletor_5V.kicad_sch | 12 | 60 | 4 |
| 14_Buzzer.kicad_sch | 6 | 32 | 3 |
| 10_Expansor_I2C.kicad_sch | 13 | 124 | 5 |
| 11_IMU_OLED.kicad_sch | 7 | 45 | 4 |
| 06_ESP32.kicad_sch | 12 | 107 | 29 |
| 15_Indicadores.kicad_sch | 6 | 32 | 4 |
| 02_Bateria.kicad_sch | 13 | 62 | 4 |
| 05_Regulador_3V3.kicad_sch | 5 | 18 | 3 |
| 01_USB.kicad_sch | 9 | 49 | 5 |
| 07_Motores.kicad_sch | 11 | 81 | 8 |

## Edição e histórico

Abrir RDK_Lite.kicad_pro e RDK_Lite.kicad_sch no KiCad. Se o editor estiver aberto com a revisão anterior, reabrir os arquivos atualizados para evitar sobrescrevê-los com a sessão antiga. Os caminhos hierárquicos mudaram porque componentes passaram a outras folhas, embora os UUIDs dos símbolos sejam os mesmos. Esta tarefa não atualizou uma PCB nem alterou bibliotecas/modelos 3D.

Originais nativos e netlist de comparação: docs/historico_PreLayout. O script scripts/layout_circuits.py reproduz esta reorganização em uma pasta temporária a partir desse histórico. Ele não é um sincronizador das edições futuras. Para continuar o projeto, editar os arquivos Rev J no KiCad. O gerador antigo build_project.py agora exige --legacy-rebuild para evitar uma sobrescrita acidental com a apresentação antiga.
