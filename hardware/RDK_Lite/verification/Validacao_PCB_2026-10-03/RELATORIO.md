# Validação elétrica e de layout — Open-RDK Lite

Data: 03/10/2026. Arquivo: `../../RDK_Lite.kicad_pcb`, SHA-256 `d12427164de4626d537dcb8a937ee1ea55f055c78bad45934751f55d06c18a3d`.

**Resultado: validação estática concluída; placa não aprovada para fabricação/energização.** O DRC e o ERC passam, mas há uma incompatibilidade de polaridade no XT30 e falta margem demonstrada de alimentação, corrente e USB. Não foram alterados PCB, esquemático, componentes ou suas posições nesta validação.

## 1. O que foi verificado

| Verificação | Resultado |
|---|---|
| ERC do esquemático, KiCad 9 | 0 ocorrências |
| DRC da PCB, KiCad 9 | 0 erros; 100 avisos de serigrafia |
| Conexões abertas | 0 |
| Correspondência PCB/esquemático | 0 divergências |
| Continuidade USB | A6/B6 → U9.14; A7/B7 → U9.13, confirmada pelo grafo nativo de cobre |
| Vias USB | 2 por sinal, cobre/furo 0,60/0,30 mm |
| Plano GND | Cobre preenchido nas duas faces; conectividade passa, mas a referência local do USB é fragmentada |
| Corrente/temperatura | Estimativas condicionais; identificados trechos sem margem para os cenários de carga |
| Polaridade do XT30 | Ligações incompatíveis com os sinais +/− do próprio footprint |
| Testes em hardware | Não realizados: não há protótipo/instrumentação conectados |

As perguntas sobre fábrica, cobre, motores e fonte USB ainda não receberam resposta durante esta análise. **Hipóteses de cálculo**, não especificações confirmadas: duas camadas, espessura total de 1,6 mm (esta consta no arquivo), cobre externo de 35 µm, metalização de furo de 25 µm, ambiente de 40 °C para os exemplos térmicos. Nenhuma temperatura calculada abaixo é uma medição ou simulação térmica da placa real.

## 2. Prioridade máxima: polaridade de J4 / XT30

A conferência do arquivo e da biblioteca local encontrou:

| Local na PCB, em mm | Ligação real | Marcação adjacente do footprint |
|---|---|---|
| J4.1, x=184,3; y=119,3 | Entrada positiva para SW1.2 | − em x=184,3; y=116,3 |
| J4.2, x=184,3; y=124,3 | GND | + em x=184,3; y=127,3 |

**A inconsistência entre marcação e ligação está confirmada.** DRC/ERC não a detectam porque o símbolo genérico de dois pinos não conhece a polaridade física do conector.

A folha original referenciada pelo footprint é [AMASS XT30PW-M, hospedada pela TME](https://www.tme.eu/Document/6eb2005a51a52592b3f19e8a450c54c8/XT30PW-M.pdf). A cópia não pôde ser renderizada localmente por bloqueio de acesso. A folha atual obtida diretamente da AMASS e inspecionada visualmente é da variante **XT30PW-M30, 2025V0**, preservada em `fontes/XT30PW-M30_AMASS_2025V0.pdf`; ela não comprova sozinha a equivalência/polaridade da peça XT30PW-M da BOM. Portanto, não classifico uma simples troca das marcas como correção suficiente.

**Correção necessária:** conferir a polaridade moldada e a vista de montagem da peça exata; alinhar símbolo, números de pad e redes da PCB. Com a numeração/marcações atualmente usadas pelo footprint, a correção provável é positivo no pad 2 e GND no pad 1, com atualização do esquemático e do cobre. Não energizar antes dessa conferência. A posição do conector pode ser preservada.

## 3. Corrente nas trilhas e transições

A extração usou a conectividade nativa do KiCad, não somente os nomes das redes. Foram identificados segmentos obrigatórios: removê-los do grafo separa origem e carga. Valores completos e UUIDs estão em `measurements.json`.

| Caminho real | Geometria encontrada | Avaliação |
|---|---|---|
| D8 → F2, entrada USB | 11,03 mm somados, 0,50 mm de largura | Conduz a carga USB comum; não aprovado para 3 A contínuos com margem térmica de 20 °C na hipótese de 1 oz |
| F1 → pontes H | Trecho comum de 0,50 mm, incluindo diagonal de 5,94 mm entre (217,8;109,878) e (222;114,078) | Esse trecho alimenta as duas pontes; não deve ser dimensionado apenas para um motor |
| F2 → banco de servos | Tronco de 1,00 mm; segmento horizontal de 28,15 mm e outros antes das derivações | Sem margem de 20 °C demonstrada para 4 A simultâneos |
| Bateria/chave → cargas | Trilhas principais de 1,00 mm | Não aprovado como caminho genérico de 6 A contínuos na hipótese adotada |
| VBAT_SYSTEM | Via única 0,60/0,30 mm em (195,67;115,136) | Transição compartilhada pelo buck e ramo dos motores; falta confirmar metalização/capacidade |
| Banco de servos | Via única 0,60/0,30 mm em (200,94;90,07) | Transição comum para o banco; precisa ser dimensionada pela soma das cargas |

Para triagem, usei o ajuste de Brooks/Adam aos dados IPC-2152 publicado no [código/documentação do calculador KiCad](https://docs.kicad.org/doxygen/tracks__width__versus__current__formula_8h_source.html):

`ΔT = 215,3 × I² × W^(-1,15) × Th^(-1)`, com W e Th em mils, para trilhas externas.

| Largura, cobre 35 µm | Corrente estimada para ΔT=10 °C | Para ΔT=20 °C |
|---|---:|---:|
| 0,50 mm | 1,40 A | 1,98 A |
| 1,00 mm | 2,09 A | 2,96 A |
| 1,50 mm | 2,64 A | 3,73 A |
| 2,00 mm | 3,11 A | 4,40 A |
| 3,00 mm | 3,93 A | 5,56 A |

O ajuste não resolve os efeitos do comprimento, pads, cobre vizinho, componentes quentes e fluxo de ar desta placa. Um pescoço curto em um pad não equivale a uma trilha longa isolada. Contudo, aqui existem trechos comuns de vários milímetros, não apenas saídas curtas de pads. Como referência inicial para ΔT=20 °C: 4 A pede aproximadamente 1,69 mm; 4,8 A, 2,32 mm; 6 A, 3,42 mm. Cobre local/polígonos e divisão de corrente entre faces podem ser alternativas, a validar.

Para a via de furo 0,30 mm, supondo parede de cobre de 25 µm e comprimento de 1,6 mm, a resistência estimada é 1,08 mΩ. Isso **não comprova sua capacidade térmica**, nem demonstra por si só que ela falhará. Sugiro dimensionar transições com vias em paralelo e confirmar a metalização da fábrica.

## 4. Alimentação USB, diodos e servos

D8 e D9 estão orientados como OR de fontes: anodos para USB/buck e catodos comuns antes de F2. Essa orientação bloqueia alimentação reversa idealmente, salvo fuga do diodo; não é um limitador de corrente. Os motores permanecem em VM_MOTOR, alimentado pela bateria e F1, sem ligação direta à rede de 5 V.

O circuito USB tem Rd de 5,1 kΩ em CC1 e CC2. **Rd não solicita nem garante 3 A.** Sem leitura da corrente anunciada em CC ou contrato PD, não há controle automático para respeitar a capacidade de qualquer porta. Uma fonte de 65 W também não entrega 65 W neste circuito sem PD: é necessário conhecer a saída de 5 V e o cabo. Ver [especificação USB-C, seção de anúncio de corrente](https://e2e.ti.com/cfs-file/__key/communityserver-discussions-components-files/196/USB-Type_2D00_C-Spec-R2.4-_2D00_-October-2024.pdf). O projeto atual não pode ser validado para ligar seis servos indiscriminadamente a uma porta de PC.

O [SS54B00000S040 especificado na BOM](https://mm.digikey.com/Volume0/opasdata/d220001/medias/docus/6240/SS54B00000S040.pdf) é NextGen/MDD; não substituí seus dados pelos de outro SS54. A folha informa Vf máximo de 0,55 V a 5 A e θJA típico de 50 °C/W em condições específicas de área de cobre. Usar Vf=0,55 V como cenário a 4 A dá 2,2 W; com ambiente de 40 °C e aquele θJA, a estimativa chega a 150 °C. Trata-se de um cenário, não da curva Vf real nem da temperatura medida; mesmo assim, não há margem demonstrada para validar D8/D9 apenas pelo rótulo “5 A”.

Estimativas ilustrativas de tensão no conector distante dos servos:

| Cenário | Resultado aproximado |
|---|---:|
| 5,00 V na entrada USB, carga de 3 A, Vf de 0,35–0,55 V | 4,21–4,41 V |
| Buck 5,52 V, carga de 4 A, Vf de 0,35–0,55 V | 4,63–4,83 V |

Os exemplos incluem resistência fria nominal de F2 (0,033 Ω) e somas de segmentos do caminho de cobre, supondo toda a carga no extremo. Não incluem retorno GND, cabo, contatos ou aquecimento; tampouco resolvem a divisão da carga entre os seis conectores. Portanto, são cenários de triagem, não uma previsão exata de tensão nos seis servos.

A [TowerPro informa 4,8 V para o SG90](https://towerpro.com.tw/product/sg90-7/), e a resposta técnica do fabricante na mesma página menciona correntes de 0,5–2 A conforme operação. Isso não define a corrente do lote do usuário, mas mostra por que seis unidades não podem ser aprovadas só pela existência de seis conectores. Mesmo 6 × 0,5 A já usa 3 A, sem contar a lógica.

**Resultado:** lógica e seis servos pelo USB, em toda a faixa de carga, não estão aprovados. Pela bateria, a compensação aproximada para 5,52 V antes de D9 não elimina quedas no fusível e nas trilhas. A seleção de fonte/orçamento de carga precisa ser fechada antes de alterar valores. Nenhum limitador ou CI novo foi incluído.

## 5. AMS1117 mantido: estabilidade, margem e temperatura

C64 está especificado como 22 µF de tântalo, coerente com a recomendação de estabilidade da [folha AMS1117 da Advanced Monolithic Systems](https://datasheet.lcsc.com/lcsc/1811142212_Advanced-Monolithic-Systems-AMS1117-3-3_C6186.pdf). A compra deve manter fabricante/tipo compatíveis; “1117” de outro fornecedor não tem automaticamente as mesmas condições.

A queda do diodo USB e de F2 reduz a entrada do regulador. Não há margem garantida para toda a faixa de carga com base nas condições especificadas de entrada da versão 3,3 V (a folha consultada caracteriza regulação a partir de 4,75 V). Isso não prova que deixará de regular com a carga real, mas impede aprovar sem medir mínimos/transientes.

Para entrada de 5 V: `P ≈ (5−3,3) × Iout`. Exemplos com θJA=90 °C/W e ambiente de 40 °C:

| Carga 3V3 | Dissipação | Junção estimada |
|---|---:|---:|
| 0,30 A | 0,51 W | 85,9 °C |
| 0,50 A | 0,85 W | 116,5 °C |
| 0,80 A | 1,36 W | 162,4 °C |

θJA real depende do layout e pode ser diferente. Não há zona dedicada de dissipação em 3V3; a aba do SOT-223 é saída, portanto não pode ser simplesmente ligada ao plano GND. O componente foi mantido conforme solicitado. Para aprová-lo, definir consumo máximo da lógica/sensores e dimensionar cobre na aba, depois medir regulação e temperatura.

## 6. Fusíveis, chave e pontes H

A [Littelfuse recomenda operação contínua em até 80% da corrente nominal da série 469](https://www.littelfuse.com/assetdocs/fuse-469-datasheet?assetguid=d3b31c14-552d-4bb1-817b-a9ddd88a8ac2), antes das correções por temperatura: F2 de 5 A corresponde a 4 A; F1 de 6 A, a 4,8 A. Isso é orçamento do fusível, não capacidade das trilhas nem limitação instantânea. F1 segue apenas no ramo das pontes.

A [chave C&K série 1000 com contatos de prata](https://www.ckswitches.com/media/2222/ck_short-form-catalogue.pdf) é especificada para 6 A em 28 V DC. A soma dos motores e da entrada do buck passa por ela. Com buck fornecendo 4 A a 5,52 V e eficiência hipotética de 90%:

| Bateria | Corrente do buck | Saldo até 6 A para os quatro motores |
|---|---:|---:|
| 6,4 V | 3,83 A | 2,17 A |
| 7,4 V | 3,32 A | 2,68 A |
| 8,4 V | 2,92 A | 3,08 A |

Esses saldos não incluem margem de partida/inrush. O fusível de 6 A dos motores não protege a soma na chave.

A [DRV8833 PWP](https://www.ti.com/lit/ds/symlink/drv8833.pdf) admite alimentação nominal de 2,7–10,8 V e anuncia 1,5 A RMS/2 A de pico por ponte, sujeito à dissipação. A bateria 2S está dentro da faixa nominal, mas faltam correntes de partida/travamento dos motores. AISEN/BISEN estão em GND: não há limitação de corrente ajustada por resistor; a proteção interna de sobrecorrente continua existindo. O corte de baixa tensão por firmware não substitui essa verificação de corrente.

## 7. USB de dados: continuidade aprovada, integridade não aprovada

A [Espressif pede par diferencial de 90 Ω ±10%, referência contínua e retorno GND nas transições](https://docs.espressif.com/projects/esp-hardware-design-guidelines/en/latest/esp32s3/pcb-layout-design.html#usb).

A geometria atual tem percurso principal de 0,20 mm de largura e 0,20 mm de separação entre bordas, duas vias por sinal e continuidade correta. Porém, a nova amostragem a cada aproximadamente 0,025 mm, ponderada pelo comprimento, encontrou GND na face oposta apenas em **49,36% de D+ e 57,73% de D−**. Há trechos de pelo menos 2,40/2,57 mm sem essa referência dentro de um único segmento. Não é um cálculo de campo, mas confirma que a exigência de referência contínua não foi atendida.

Como comparação puramente ilustrativa, a [aproximação de microstrip acoplada publicada pela TI](https://www.ti.com/lit/an/slva531a/slva531a.pdf), com dielétrico de 1,53 mm, Er=4,1–4,5, cobre de 35 µm e geometria 0,20/0,20 mm, dá cerca de 159–164 Ω. **Esse não é o valor da PCB atual**: o modelo pressupõe plano contínuo e não inclui o GND coplanar, máscara, descontinuidades ou pads. Ele demonstra somente que escolher 0,20/0,20 mm não estabelece 90 Ω por si só. Não foi feita simulação eletromagnética nem medição TDR/olho USB.

Correção proposta: reservar um corredor para o par e uma referência GND contínua, deslocando trilhas conflitantes; definir geometria com a construção real da fábrica, incluindo cobre coplanar se mantido. Pode exigir reorganização importante do roteamento, mesmo sem mover componentes. Depois verificar enumeração, programação e transferência contínua nos dois sentidos do cabo e sob carga dos motores/servos. Esses ensaios permanecem não executados.

## 8. Desacoplamento, serigrafia e documentação

Distâncias retas entre centros dos pads, novamente medidas no arquivo atual:

| Capacitor | Destino | Distância |
|---|---|---:|
| C103 | alimentação de D3 | 21,95 mm |
| C72 / C77 | VM de U10 / U11 | 6,86 / 7,36 mm |
| C84 / C85 | VCC de U12 | 6,84 / 6,68 mm |
| C68 / C67 / C66 | entrada 3V3 de U9 | 4,51 / 2,46 / 6,28 mm |
| C64 | saída/aba de U8 mais próxima | 2,92 mm |

A distância não é um limite universal nem o comprimento real da malha. C103 é o principal candidato a reposicionamento. Pontes e expansor também merecem retorno local curto. O WROOM tem desacoplamento interno; não apliquei requisitos do chip ESP32 nu aos capacitores externos. Com a restrição atual de não mover componentes, essas distâncias permanecem e não podem ser declaradas “corrigidas” pela simples existência de GND.

Os 100 avisos de serigrafia são 59 sobreposições, 36 contatos com cobre e 5 afastamentos da borda. Não os suprimi. O problema de polaridade de J4 tem prioridade sobre os conflitos de texto comuns. Há ainda nota obsoleta em F2 na BOM mencionando TPS2121; esse CI foi retirado e não oferece proteção no circuito atual. Essa referência documental precisa ser eliminada na próxima revisão.

## 9. Recomendação e decisões restantes

1. Resolver a associação física de polaridade do XT30 antes de qualquer energização.
2. Confirmar cobre/fábrica e correntes dos motores, lógica e servos. Dimensionar os caminhos comuns de potência e as transições entre faces para essas cargas.
3. Fechar a alimentação dos servos via USB: a arquitetura atual com diodo e fonte sem capacidade confirmada não garante tensão/corrente. Não escolher uma alteração de arquitetura sem a decisão do usuário.
4. Manter o AMS1117, dimensionar sua dissipação e conferir a margem mínima de entrada.
5. Refazer o corredor USB com referência contínua e geometria calculada para a construção escolhida.
6. Decidir se os capacitores críticos podem ser aproximados; caso contrário, a limitação física continua explícita.
7. Corrigir serigrafia e documentos; repetir DRC/ERC após qualquer mudança.

Para concluir a validação física serão necessários ensaios com fonte limitada em corrente, medição das alimentações e ripple nos pinos, partidas simultâneas e travamento controlado dos motores/servos, verificação térmica em carga e testes USB sob essa carga. A tensão mínima deve respeitar os componentes efetivamente comprados e a temperatura deve ter margem em relação aos limites de junção; não basta verificar que o sistema liga uma vez. Nenhum desses ensaios foi declarado como realizado.

## Evidências reproduzíveis

- `drc.json`, `erc.json`: saídas atuais do KiCad.
- `measurements.json`: conectividade, segmentos, vias e distâncias.
- `calculations.json`: hipóteses e cenários numéricos.
- `usb_and_polarity.json`: amostragem da referência USB e coordenadas das marcações de J4.
- `audit_layout.py`, `electrical_screening.py`, `usb_reference.py`: scripts de leitura/cálculo, sem edição do projeto.

As resistências de percurso em `measurements.json` somam segmentos completos e vias, usando cobre a 20 °C; não são resistências equivalentes de uma malha com derivações. Não usar esses valores como resultado de simulação de distribuição de corrente. Os limites reais permanecem dependentes da montagem, construção e carga.
