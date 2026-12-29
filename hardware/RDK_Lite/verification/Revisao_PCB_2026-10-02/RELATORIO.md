# Revisão da PCB Open-RDK Lite — 02/10/2026

Arquivo inspecionado: `RDK_Lite.kicad_pcb`, 107 footprints, 938 segmentos/vias, duas camadas de cobre, espessura geral declarada de 1,6 mm. Nenhuma alteração de PCB ou esquemático foi realizada nesta revisão.

**Resultado: não liberar para fabricação.** Há erros físicos de conexão, vias inválidas e roteamento USB inadequado como par diferencial. Conferência com o esquemático: zero divergências de componentes/redes; os 389 pinos do esquemático correspondem à revisão N. Isso não significa que o cobre esteja correto.

DRC atual: **194 ocorrências (77 erros e 117 avisos), mais 43 conexões abertas**, zero divergências de paridade. Muitos avisos são de serigrafia, mas os problemas abaixo são elétricos e mecânicos reais. Arquivos de evidência: `drc.json`, `measurements.json` e `distancias_capacitores.csv` nesta pasta.

## 1. Curtos físicos nos encoders — prioridade imediata

Cinco ocorrências de curto identificam três sinais unidos a cobre de 3V3:

| Sinal | ESP32 U9 | Região x, y (mm) |
|---|---|---|
| ENC2_B / GPIO15 | pino 8 | 212,750; 79,870 |
| ENC3_A / GPIO16 | pino 9 | 212,750; 81,140 |
| ENC4_B / GPIO21 | pino 23 | 224,675; 88,740 |

O esquemático está correto: cada canal A/B liga somente o conector ao GPIO. A PCB salva atualmente contém novamente segmentos de 3V3 sobre esses pads. Alguns UUIDs coincidem com segmentos removidos na revisão anterior; a causa da reintrodução não foi determinada. Eliminar esses ramos de cobre, preservar a alimentação real e rotear os oito canais individualmente. As oito ligações dos encoders ainda aparecem abertas.

## 2. USB — continuidade correta, geometria a corrigir

Verificação por conectividade de cobre confirmou J1 A6/B6 → U9.14 (D+) e J1 A7/B7 → U9.13 (D−). Não houve indicação de curto, circuito aberto ou via pendurada nas redes de dados USB.

Entretanto, os dois sinais percorrem caminhos separados, em parte sobre camadas diferentes. Não formam um par paralelo com espaçamento constante. D+ usa duas vias; D− usa quatro. A largura das trilhas é 0,20 mm. A soma de todos os segmentos é 49,45 mm para D+ e 45,90 mm para D−: esses totais incluem as pontes entre os contatos duplicados do conector, excluem o trajeto vertical das vias e **não são uma medição de skew elétrico**.

| Sinal | Centro da via x, y (mm) | Diâmetro / furo (mm) |
|---|---|---|
| D+ | 182,7; 94,2 | 0,60 / 0,30 |
| D+ | 210,0; 87,8 | 0,50 / 0,25 |
| D− | 181,1; 84,5 | 0,50 / 0,25 |
| D− | 186,0; 82,7 | 0,50 / 0,25 |
| D− | 204,4; 87,2 | 0,50 / 0,25 |
| D− | 209,6; 87,2 | 0,50 / 0,25 |

Cinco vias USB violam o mínimo de 0,60 mm configurado no projeto. Vias de 0,50/0,25 mm têm anel de 0,125 mm: não são impossíveis de fabricar por definição, mas exigem capacidade confirmada da fábrica e regras coerentes. A via de 0,60/0,30 mm passa nesse critério.

Não existem zonas de cobre nem vias GND independentes no arquivo. Há pads passantes GND, mas os mais próximos das transições USB estão entre 5,0 e 13,5 mm, sem constituir um par de retorno junto às vias USB. Existem também conexões GND abertas. Portanto falta uma referência contínua e um caminho de retorno adequado para o par.

A orientação da [Espressif para USB](https://docs.espressif.com/projects/esp-hardware-design-guidelines/en/latest/esp32s3/pcb-layout-design.html#usb) é rotear os sinais juntos, com comprimentos equivalentes, impedância diferencial de 90 Ω ±10%, referência contínua e poucas transições, acompanhadas de vias de retorno GND quando necessárias.

**Correção proposta:** manter J1 na posição atual, refazer D+/D− como par, preferencialmente em uma face, sobre referência GND contínua. Se forem necessárias mudanças de camada, fazê-las em conjunto, com geometria simétrica e vias GND próximas. Definir largura/espaçamento a partir da construção real da placa. O único netclass é Default; não há classe específica nem regras de comprimento/impedância USB configuradas.

Não foi possível calcular ou certificar impedância real: faltam stackup detalhado do fabricante, constante dielétrica e espessura de cobre, além da própria geometria de retorno contínuo. Não foi realizada simulação eletromagnética, análise de olho ou medição em protótipo. O número diferente de vias aumenta a assimetria, mas isoladamente não prova falha de comunicação.

![Rotas USB: vermelho D+, azul D−](USB.png)

VBUS também tem uma ligação aberta entre grupos de pads de J1 (B9/A9 no DRC). Revisar a união de todos os contatos VBUS e GND do conector. Há trechos de VBUS de 0,30–0,50 mm; a capacidade para alimentar servos não está validada apenas pelo fusível de 5 A.

## 3. Vias com furo maior que o cobre — prioridade imediata

Estas seis vias têm **diâmetro externo 0,50 mm e furo 1,00 mm**, resultando em anel negativo de −0,25 mm. Precisam ser corrigidas, não apenas ter a regra afrouxada:

- 5V_SERVO: x=200.940, y=90.070 mm.
- VBAT_SYSTEM: x=195.670, y=115.136 mm.
- 3V3: x=181.479, y=94.400 mm.
- 3V3: x=205.250, y=77.900 mm.
- 3V3: x=204.100, y=77.900 mm.
- 3V3: x=181.479, y=104.300 mm.

Há ainda duas vias ESP_EN exatamente sobrepostas em (235,0625; 123,675) mm. Remover a duplicata e conferir a conexão. As vias 3V3 de (205,25; 77,9) e (204,1; 77,9) também violam distância entre furos, em função dos furos de 1 mm. No total, 49 vias ficam abaixo do diâmetro mínimo configurado; sete estão sem conexão completa entre camadas.

## 4. Desacoplamento e distâncias

As distâncias são **retas, entre centros dos pads de alimentação**, não comprimentos de trilha e nem limites universais. O caminho real e o retorno GND podem ser maiores. Não há plano GND; aproximar capacitores sem corrigir o retorno não resolve tudo.

| Capacitores | Destino | Distâncias (mm) | Avaliação |
|---|---|---|---|
| C103 100 nF | D3 WS2812B-V6, VDD | 21,95 | Principal reposicionamento: levar para junto de D3, com retorno curto. |
| C72 / C77 100 nF | U10 / U11, VM | 6,86 / 7,36 | Aproximar dos pinos VM/GND das pontes H. |
| C73 / C78 22 µF | U10 / U11, VM | 4,27 / 4,85 | Aproximar também; são os cerâmicos de reserva local das pontes. |
| C84 / C85 | U12 TCA9548A, VCC | 6,85 / 6,68 | Reposicionar, priorizando C84 de 100 nF junto ao pino 24. |
| C68 100 nF | U9 módulo ESP32, 3V3 | 4,51 | Pode ficar mais próximo da entrada 3V3 do módulo. |
| C67 1 µF | U9 módulo ESP32, 3V3 | 2,46 | Próximo; revisar principalmente o retorno GND. |
| C66 10 µF | U9 módulo ESP32, 3V3 | 6,28 | Melhorar alimentação local; menor prioridade que os casos acima. |
| C51 / C52 / C53 | U7 buck, VIN | 1,83 / 3,05 / 3,20 | Relativamente próximos; revisar laço VIN–GND e via inválida de entrada. |
| C49 bootstrap | U7 BOOT | 1,59 | Próximo; manter laço BOOT–SW curto. |
| C63 / C64 | U8 AMS1117, entrada / saída | 2,04 / 2,92 | Posição razoável; corrigir vias de saída e continuidade do GND. |
| C70/C71 e C75/C76 | VCP/VINT de U10/U11 | 2,24–2,46 | Relativamente próximos; não dispensam bom retorno. |
| C94/C95/C96 | U13 IMU | 2,37–2,75 | Distância pequena; vários pads GND da IMU ainda estão abertos. |

O ESP32 utilizado é um **módulo WROOM**, que já tem desacoplamento interno. Esta avaliação trata da entrada de alimentação da placa base; não aplica exigências de posicionamento do chip nu aos componentes externos do módulo.

Para as pontes H, a [TI recomenda cerâmicos junto aos pinos VM, VCP e VINT e área de cobre adequada para o PowerPAD](https://www.ti.com/lit/ds/symlink/drv8833.pdf). Para o buck, a [TI recomenda laços curtos, caminhos VIN/GND largos e retorno dos capacitores de baixa impedância](https://www.ti.com/lit/ds/symlink/tps56637.pdf). A ausência de plano/cobre de dissipação merece correção antes de avaliar carga máxima de motores/servos. Não foi feita simulação térmica.

## 5. Demais pendências

- 43 ligações abertas: incluem GND, encoders, comandos da ponte U10, RGB, expansão e alimentação. Pads duplicados que possam ser unidos internamente pelo componente exigem interpretação; os 43 itens não equivalem necessariamente a 43 circuitos totalmente inoperantes.
- O contorno possui segmentos, mas está **aberto**, com erro indicado junto de (170,0; 80,3) mm. Corrigir antes de confiar nas distâncias à borda; existem oito ocorrências de cobre/borda.
- Terminais de saída do AMS1117 aparecem separados no cobre. Mesmo sendo o mesmo nó interno do componente, revisar sua ligação e dissipação externa.
- Trilhas de potência apresentam larguras variadas, inclusive estreitamentos de 0,20 mm. Não considerar todos como erro: alguns são derivações de sinal/feedback. Dimensionar especificamente os caminhos principais, vias e retorno para a corrente, cobre e temperatura admitidos; fusíveis não validam capacidade do layout.

## Ordem recomendada

1. Eliminar os curtos dos encoders e corrigir as seis vias inválidas/duplicadas.
2. Fechar o contorno e planejar GND contínuo e seus retornos.
3. Refazer o par USB e conferir os contatos de alimentação de J1.
4. Reposicionar C103, desacoplamento das pontes e do expansor; revisar os demais laços.
5. Completar o roteamento, recalcular regras com a fábrica, preencher zonas e repetir DRC/paridade.

O relatório é uma revisão estática do arquivo salvo, não uma certificação elétrica ou térmica. As recomendações não foram aplicadas ao projeto.

SHA-256 do arquivo revisado: `824e6619cc54ce19ef4c7ff298b22e1bae47cd7053170ba715bb0678713421db`.
