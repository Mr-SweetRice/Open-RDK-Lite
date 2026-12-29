# Revisão da PCB — 19/10/2026

Projeto: `../../RDK_Lite.kicad_pro`. Construção informada: **2 camadas, 1,6 mm, cobre externo de 1 oz**. Limites informados: **servos 2,5 A no grupo**, **motores 3 A de pico no grupo**, **3V3 1 A**. Não houve medição em protótipo.

**Estado: correção parcial; não liberar para fabricação.** PCB atual SHA-256 `640748deeefbbc52a1f063dd0424191b8ff9aa3daabb2ac5f245fcb55bf83909`. A versão recebida, SHA-256 `a939e727ba9cd3dc38c1c99b0c1121c7ab14f2538777b2bc3c519b6c9b7af5ab`, foi preservada em `RDK_Lite_antes.kicad_pcb`.

## Alterações na PCB

- XT30 J4: pad **1 = GND (−)** e pad **2 = positivo (+)**; novo cobre de 2,0 mm liga J4.2 à chave SW1.2. O esquemático já exigia essa associação. Conferir a polaridade moldada na peça comprada antes de energizar.
- Via de U9.15, `VBAT_ADC`, saiu do centro do pad para (213,1; 88,74 mm), com conexão nas duas faces.
- Via de U9.40, GND, saiu do pad para (231,25; 70,98 mm); há ligação pela face superior e a via foi configurada como tented nas duas faces. O furo está fora da área do pad. Confirmar com a fábrica a resolução da máscara nessa região estreita.
- Posicionamento, rotação e UUID dos 107 componentes foram preservados. O caminho `VBUS_USB → D8 → F2 → 5V_SERVO` permanece, conforme a decisão de permitir alimentação dos servos pelo USB e bloquear seu acionamento no firmware sem bateria.

DRC KiCad 9: **0 erros, 0 desconectados, 0 divergências com o esquemático**; 100 avisos de serigrafia já existentes (59 sobreposições, 36 sobre cobre, 5 borda). ERC: **0 ocorrências**. Evidências: `drc.json`, `erc.json`. DRC/ERC não validam corrente, dissipação nem impedância USB.

## Vias nos terminais do ESP32

No arquivo recebido, havia cinco vias de furo passante dentro dos pads SMD de U9: 15, 34, 35, 36 e 40. Após as duas alterações acima, **três permanecem**:

| Pad | Rede | Centro do furo (mm) |
|---|---|---|
| U9.34 | BTN1 | (230,25; 78,60) |
| U9.35 | BTN2 | (230,25; 77,33) |
| U9.36 | BUZZER_PWM | (230,25; 76,06) |

São conexões elétricas válidas, mas o furo aberto no pad pode absorver solda, reduzir o filete e dificultar a montagem do módulo. [O manual do KiCad](https://docs.kicad.org/10.0/en/pcbnew/pcbnew.html) descreve esse risco e os tratamentos IPC-4761. Para fabricar com essas três vias onde estão, especificar **preenchimento e capeamento de cobre, tipo VII**, aceito pela fábrica e pelo montador. Se a fabricação for convencional, será preciso deslocá-las com reroteamento dos sinais vizinhos. A tentativa de deslocamento simples foi descartada porque gerou curtos no DRC. Tenting comum, sozinho, não substitui preenchimento/capeamento dentro do pad exposto.

## USB de dados

D+ e D− mantêm continuidade correta do conector ao U9, com **45,210 mm** de trilhas em cada rede e **duas vias de sinal por rede**. A diferença de comprimento é menor que 0,001 mm. Porém, a amostragem do centro das trilhas indica GND na face oposta em aproximadamente **49,47% de D+** e **58,14% de D−**. Essa amostragem não mede impedância. A referência fragmentada e a geometria de 0,20/0,20 mm impedem declarar 90 Ω ±10% na construção indicada. [A Espressif requer referência contínua e vias GND de retorno junto às mudanças de camada](https://docs.espressif.com/projects/esp-hardware-design-guidelines/en/latest/esp32s3/pcb-layout-design.html#usb). **O USB de dados não está resolvido para fabricação:** é preciso reorganizar o corredor do par, manter GND contínuo, dimensionar a seção com o empilhamento real da fábrica e repetir o DRC. A posição de J1 e os componentes próximos podem precisar mudar.

## Potência com as correntes informadas

- Servos 2,5 A + entrada do regulador 3V3 aproximadamente 1 A = **3,5 A na linha comum 5V_SERVO**, além de consumo quiescente e outras cargas ligadas diretamente em 5 V, se existirem. F2 de 5 A tem referência de projeto contínuo de cerca de 4 A a 25 °C antes da correção térmica, conforme a [Littelfuse série 469](https://www.littelfuse.com/assetdocs/fuse-469-datasheet?assetguid=d3b31c14-552d-4bb1-817b-a9ddd88a8ac2). A corrente de 3,5 A não reprova F2 sozinha, mas requer temperatura ambiente e cargas adicionais.
- A PCB atual tem trecho de 0,5 mm entre D8 e F2, tronco de 1,0 mm em 5V_SERVO e uma transição compartilhada por via 0,60/0,30 mm em (200,94; 90,07 mm). Para cobre externo de 1 oz, a triagem com a fórmula Brooks/Adam associada ao [calculador KiCad](https://docs.kicad.org/doxygen/tracks__width__versus__current__formula_8h_source.html) estima aproximadamente **62 °C** de elevação em 0,5 mm e **28 °C** em 1,0 mm a 3,5 A se tratados como trilhas isoladas longas. Não são temperaturas medidas; os pads e cobre vizinho alteram o resultado. O caminho comum não está aprovado para 3,5 A contínuos.
- Com 5,0 V na entrada de U8/AMS1117 e 1 A em 3V3, a dissipação linear é **1,7 W**. Para manter junção abaixo de 125 °C com ambiente de 40 °C, seria necessária resistência térmica junção–ambiente de no máximo **50 °C/W**. A PCB atual não possui área 3V3 dedicada à aba do SOT-223 para demonstrar isso. Com alimentação USB, a queda em D8/F2/cabo reduz a margem de entrada. **1 A contínuo em 3V3 não está validado**; recomenda-se regulador chaveado de 3,3 V e revisão do roteamento, ou ensaio térmico/tensão mínima com carga real se 1 A for apenas pico curto. Ver [folha AMS1117](https://datasheet.lcsc.com/lcsc/1811142212_Advanced-Monolithic-Systems-AMS1117-3-3_C6186.pdf).
- O buck TPS56637 é especificado para **6 A de saída**, portanto a demanda nominal de aproximadamente 3,5 A na saída não excede sua corrente declarada; tensão, ripple e térmica da implementação continuam pendentes. [Folha TI](https://www.ti.com/lit/ds/symlink/tps56637.pdf).
- Para buck em 5,52 V, 3,5 A de saída e **eficiência hipotética de 90%**, a entrada consome aproximadamente 3,35 A a 6,4 V de bateria; 2,90 A a 7,4 V; 2,56 A a 8,4 V. Somando os **3 A de pico** dos motores, a chave conduziria aproximadamente **6,35 / 5,90 / 5,56 A** nesses três casos. A [C&K série 1000](https://www.ckswitches.com/media/1429/1000.pdf) especifica 6 A a 28 V DC para a variante usada. Como os 3 A são pico, não tratei 6,35 A como corrente contínua; sem duração, forma de onda e simultaneidade, o pico não pode ser certificado apenas pela corrente nominal da chave. F1 protege somente os motores.
- USB continua podendo energizar os pinos de potência dos servos, como solicitado. O bloqueio em firmware deve atuar antes de habilitar PWM e após perda de bateria; esse comportamento não foi testado. A placa não negocia USB-PD nem mede a corrente anunciada pela fonte, então 3,5 A de carga total não podem ser presumidos de uma porta USB genérica.

**Próxima revisão necessária:** concluir o corredor USB, fechar o tratamento das três vias em pad com a fábrica ou reroteá-las, reforçar os caminhos comuns de potência e resolver a dissipação de U8 para 1 A. Depois validar USB, tensões e temperatura em protótipo sob carga simultânea. A PCB atual deve ser reaberta no KiCad antes de editar; um editor com versão anterior em memória pode sobrescrever esta revisão ao salvar.
