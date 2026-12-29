# Revisão de engenharia — L

Bateria XT30 → SW1 deslizante na PCB → VBAT_SYSTEM. C&K 1101M2S2CQE2, 6 A a 28 V DC. Pino 2 comum recebe a bateria, pino 3 é saída e pino 1 não conectado. J31 removido. Sem MOSFET de chaveamento e sem proteção contra inversão da bateria. SW1 não corta USB. A corrente TOTAL da bateria (motores + entrada do buck) deve respeitar 6 A; F1 protege apenas os motores, não a soma. Não há limitação automática a 6 A; verificar partidas/travamentos e energização.

VBAT_SYSTEM deriva em dois ramos: F1 6 A → pontes H; buck TPS56637 → D9. USB-C VBUS → D8. Os cátodos de D8/D9 unem-se em 5V_OR → F2 5 A → 5V_SERVO. Motores não recebem energia do USB. Fusíveis preservados, sem novo BMS, carregador, balanceador ou boost.

D8/D9: SS54B00000S040, SMB, 5 A/40 V. Pino 1 cátodo, 2 ânodo. O diodo bloqueia o retorno de potência para a outra fonte, mas há corrente de fuga; não fornece isolação galvânica. Não existe mais limitação eletrônica comum de corrente, partida suave ou prioridade fixa do TPS2121. Fonte de maior tensão após queda tende a fornecer a carga. Cada diodo pode dissipar cerca de 2,2 W a 4 A com Vf=0,55 V; validar cobre, temperatura e derating. Não presumir 5 A contínuos apenas pelo nome do componente.

O AMS1117-3.3 permanece: 1 GND, 2 OUT/aba, 3 IN, SOT-223. C62/C63/C64 e demais desacoplamentos necessários permanecem. C64 é 22 uF/10 V de tântalo, conforme o circuito existente. Dissipação aproximada (Vin−3,3)×I3V3; a corrente utilizável depende do cobre e temperatura.

Buck ajustado com aprovação para compensação aproximada: R46=82k 1% e R47=10k 1%, Vout=0,6×(1+82/10)=5,52 V antes de D9. Com Vf=0,55 V, seriam 4,97 V após D9 antes de perdas no fusível e trilhas; em carga leve a queda é menor e a tensão aumenta. Não são 5 V precisamente regulados depois do diodo. Para Vf ilustrativo de 0,3 a 0,55 V, saída nominal 5,22 a 4,97 V; essa faixa não é garantia para toda corrente/temperatura. A tolerância da referência e dos resistores também se soma. A aproximação tem como limite superior a saída do buck quando Vf tende a zero. Validar tolerância dos servos reais e a regulação com bateria perto da descarga; falta de margem entre entrada e saída pode reduzir a tensão.

Realimentação, compensação R49/C50 e capacitores de saída permanecem antes de D9. Isso mantém a medição do buck independente da entrada USB. Não foi inserido o diodo na malha de controle. O nome de rede 5V_BUCK foi mantido por compatibilidade, mas significa 5,52 V nominais nesta revisão. EN aberto habilita U7 conforme TI; MODE aterrado mantém Eco-mode. PG está sem conexão e R48 foi removido.

USB continua em 5 V externos, sem PD, detecção de Rp ou comando para limitar servos. D8 reduz a tensão útil. A margem de dropout do AMS1117 com USB fraco/cabo longo pode ser insuficiente sob carga. O aumento do buck não resolve essa condição com bateria ausente. Ensaiar brownout da lógica e funcionamento dos SG90. Não prometer seis servos em corrente máxima simultânea. CC1/CC2 mantêm 5,1k. U2 referencia 5V_SERVO sem criar caminho alternativo de alimentação entre USB e buck.

F1 0469006.WR: 6 A/24 V; F2 0469005.WR: 5 A/32 V; ambos lentos. O orçamento anterior de 4 A no ramo comum continua dependente de temperatura e fonte. O fusível não é um limitador preciso nem instantâneo. Corrente de curto do pack e coordenação das proteções permanecem pendentes.

ADC preservado: R128=100k/R129=47k/C104=100n, GPIO3. Mede VBAT_SYSTEM antes de F1; não detecta fusível dos motores aberto nem subtensão individual de célula. Limites dependem da bateria ainda não escolhida.

Botões SW4–SW7 ligam diretamente GPIO41/42/47/48 a GND, com pull-ups internos/debounce por firmware. C98–C101 removidos; C69 no EN mantido. J8/J11 nFAULT, J26 INT e resistores R58/R65 foram removidos; U10.8/U11.8/U13.4/U13.9 marcados sem conexão. J28 continua sendo expansão GPIO45/46.

I²C, seis saídas SG90 e LEDs de alimentação preservados. Oito avisos ERC anteriores correspondem aos sinais dos encoders unidos a 3V3; isso impede o funcionamento normal desses sinais e deve ser resolvido antes de fabricar. A polaridade pin/pad do XT30 permanece pendente de conferência física. PCB com todos os componentes incluídos; posicionamento final, contorno e roteamento pendentes. Consultar DRC. Não houve bancada, simulação dinâmica nem validação térmica.

Fontes: [TPS56637](https://www.ti.com/lit/ds/symlink/tps56637.pdf), [SS54B SMB](https://www.mdddiodes.com/wp-content/uploads/2022/08/SS54B00000S040.pdf), [borne Phoenix 1711725](https://mall.phoenixcontact.com.cn/commodity/detail/MKDS3-2-5%2C08-1711725), [fusível Littelfuse 469](https://www.littelfuse.com/assetdocs/fuse-469-datasheet?assetguid=d3b31c14-552d-4bb1-817b-a9ddd88a8ac2). Documentação anterior preservada no backup.


## RGB e sincronização da PCB — revisão L

D3 WS2812B-V6 5050: 1 VDD=3V3, 2 DOUT sem conexão, 3 VSS=GND, 4 DIN via R118 330 ohms. R119 100k de RGB_DATA a GND mantém nível definido; C103 100n permanece entre 3V3 e GND. Removidos U14 e C102. O modelo 2020 anterior tinha outra pinagem; símbolo, footprint, modelo 3D e nets foram atualizados conjuntamente. Encapsulamento local KiCad 5050 com modelo STEP de encapsulamento, não uma reprodução óptica do LED aceso.

A versão V6 permite alimentação nominal de 3,3 V; utilizar explicitamente V6 na compra. O documento V1.1 consultado informa 12 mA por cor: reservar aproximadamente 36 mA para RGB branco, além dos demais consumidores de 3V3, e validar com o lote comprado. Não elevar a tensão do AMS1117 para compensar LEDs. A tolerância e transientes da linha de 3,3 V ainda devem ser ensaiados.

PCB revisão M: 107 footprints e 107 itens na BOM; SW1 agora embarcada, J31 removido. Acrescentados 12 componentes em posições preliminares; não houve novo roteamento. Manter futura montagem na face superior. O arquivo recebido não possui Edge.Cuts; completar contorno, posicionamento, roteamento e revisão elétrica antes da fabricação. C67 deve receber posicionamento final próximo a VDD do ESP32; não considerar a posição provisória como recomendação de desacoplamento.

Fonte: [datasheet Worldsemi WS2812B-V6 V1.1](https://datasheet.lcsc.com/datasheet/pdf/0689d8fd6dabfc7959e82552d4ffad8b.pdf), páginas 2–4: pinagem 5050, alimentação em 3,3 V e protocolo.


## Chave deslizante — revisão M

Modelo escolhido: C&K/Littelfuse 1101M2S2CQE2 (SPDT ON-NONE-ON usado como liga/desliga). Corpo 12,70 × 6,60 mm; M2 sem abas de painel, terminação C reta, acionador S2 curto. S1 não é oferecido nesta versão SPDT segundo o catálogo. Seleção compacta dentre as opções verificadas, sem afirmar ser a menor do mercado.

Fonte: https://www.littelfuse.com/assetdocs/littelfuse-ck-slide-1000-series-datasheet?assetguid=68a2b41e-19a4-4cf4-821b-aca78a430f00

Footprint local: três terminais em passo de 4,70 mm, furação de 1,85 mm, pads de 2,80 mm. Confirmar a peça comprada contra o desenho mecânico antes de fabricar. Modelo VRML reconstruído com corpo, atuador e terminais diferenciados; não é modelo CAD homologado do fabricante. Altura e detalhes cosméticos do modelo são aproximados. Não houve novo roteamento; capacidade térmica do cobre ainda deve ser dimensionada.


## Encoders — revisão N

Retirada a união incorreta de A/B com 3V3 em U9 e J9/J10/J12/J13. Cada sinal tem apenas dois pontos: o conector do motor e o GPIO correspondente. Alimentação 3V3 e terra dos módulos preservados. Nenhum resistor ou capacitor de encoder acrescentado; circuito do encoder fica na placa do motor. ERC atual: zero erros e avisos. PCB sincronizada; seis segmentos antigos incorretos removidos, 593 preservados. Conexões dos encoders aguardam roteamento. As observações anteriores sobre curto de encoder em 3V3 estão resolvidas por esta revisão.
