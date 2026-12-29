# Open-RDK Lite
O Open-RDK Lite é um kit de robótica com um ambiente de desenvolvimento completo, que integra três etapas principais:

Construção digital do robô → Programação → Simulação ou montagem física

A proposta consiste em um controlador principal programável, equipado com diversos recursos e interfaces para a conexão de sensores e atuadores, permitindo o desenvolvimento de diferentes projetos robóticos.

No Open-RDK Lite Hub, o usuário constrói seu robô por meio de blocos que representam o controlador, os sensores e os atuadores, criando um modelo digital completo em uma interface intuitiva e interativa.

Após a construção digital e a programação, o usuário pode optar por dois caminhos:
- Simulação: testar o funcionamento do robô em um ambiente virtual, validar a programação e realizar ajustes antes da montagem física.
- Montagem física: construir o robô utilizando os componentes físicos correspondentes ao modelo digital e transferir a programação para o controlador.
Essa integração entre os ambientes físico e virtual proporciona maior flexibilidade ao processo de aprendizagem e desenvolvimento de projetos robóticos.
Descrição do hardware:

1. Controlador
O controlador principal possui os seguintes recursos:
- Display OLED;
- Unidade de medição inercial (IMU);
- Oito portas I²C independentes, destinadas principalmente à conexão de sensores;
- Quatro portas para motores com encoder;
- Seis portas para servomotores;
- Entrada de alimentação para baterias 2S de 7,4 V.
2. Sensores
Atualmente, ainda não foram integrados sensores externos à plataforma. Para a fase alfa do projeto, está prevista a integração dos seguintes sensores:
- TCS34725 – sensor de cor;
- VL53L0X – sensor de distância por tempo de voo (ToF);
- VL53L1X – sensor de distância de maior alcance por tempo de voo (ToF).
- Também está previsto o desenvolvimento de um sensor de linha próprio, com oito canais de leitura e comunicação via I²C.
- Adicionalmente, considera-se a integração de sensores de pressão, umidade, temperatura e frequência cardíaca.

3. Atuadores
Atualmente, a plataforma dispõe de um sistema de controle completo para os seguintes motores de corrente contínua (CC) com encoder:
- JGA25-371;
- N20.
A plataforma também oferece suporte a servomotores de 9 g, permitindo a conexão de até seis unidades simultaneamente para aplicações que envolvam controle de posição, mecanismos articulados, garras e braços robóticos.

## Estrutura do repositório

[Contexto do projeto e pendências de integração](CONTEXTO_PROJETO.md) · [Projeto eletrônico KiCad](hardware/README.md)

| Diretório | Responsabilidade |
| --- | --- |
| [hardware/](hardware/) | Projeto KiCad da placa, bibliotecas portáteis, BOM, documentação e verificações. |
| [web/](web/) | Hub em React, editor 3D e ponte local entre o navegador e o ESP32. |
| [firmware/](firmware/) | Aplicação ESP-IDF com controle dos motores, comunicação e execução Lua. |
| [panel/](panel/) | Cliente Rust de referência para protocolos USB e Wi-Fi. |
| [examples/](examples/) | Integração em Python com o SDK do Open-RDK. |
| [docs/](docs/) | [Arquitetura](docs/arquitetura.md) e [medições de bancada](docs/relatorio-recursos.md). |

## Abrir o Hub

Com Node.js 20.11 ou superior e npm, execute na raiz do projeto.

```powershell
npm --prefix web ci
npm --prefix web run build
npm --prefix web run preview -- --port 5194 --strictPort
```

Abra `http://127.0.0.1:5194/` no Chrome ou Edge. Para configurar uma placa nova, abra **Controlador**, conecte pelo USB, salve a rede WPA2 de 2,4 GHz e use **Vincular ao Hub por USB**. A ponte guarda a chave em `web/.rdk-device-key`, fora do Git. Para modelar ou editar blocos e Lua offline, abra o arquivo gerado `web/dist/index.html`. [Guia do Hub](web/README.md)

Abra **Ajuste de motores** para calibrar pulsos por volta, ajustar os PIDs de velocidade e posição, filtro, zona morta, polaridades e limite de PWM. **Aplicar** altera o perfil ativo e **Gravar na placa** persiste esse perfil. Escolha o motor, o modo RPM, posição ou PWM e acompanhe a referência e a medição no gráfico. **Parar** e **Esc** encerram o ensaio. O firmware encerra um ensaio sem consultas em cerca de 500 ms. A página oferece Wi-Fi ou USB, um motor por ensaio, leitura das contagens e console de bancada.

O M1 tem um perfil individual de PID e filtro. A referência aceita vai até ±750 RPM e a aproximação do teto usa referência interna de até 725 RPM para dar margem à correção de velocidade. No console, `TUNE M1` lê os ganhos e o filtro, `SYS RATE` lê a frequência do controle e da medição e `SYS CONTROL` informa o período e os contadores do controle.

O PID de velocidade acompanha uma referência com rampa. Nos comandos com duração, a rampa de desaceleração começa antes do fim do tempo. Os movimentos por ângulo que aguardam a chegada usam uma trajetória com aceleração, velocidade limitada a 150 RPM e desaceleração antes do alvo. O PID de posição acompanha o ângulo dessa trajetória e usa a velocidade do encoder para amortecer a aproximação. **Definir ângulo absoluto** atualiza a referência diretamente para permitir trocas de alvo em um laço. [Controle de motores no Pybricks](https://docs.pybricks.com/en/stable/pupdevices/motor.html)

Cada canal pode ter um modelo calibrado por `TUNE MODEL motor atrito+ atrito- pwm_por_rpm+ pwm_por_rpm- pwm_por_rpm_s`. Os coeficientes antecipam o PWM para vencer atrito e acelerar. Um observador usa o PWM aplicado para prever a velocidade e a corrige com a posição do encoder. `TUNE MODEL motor` lê os coeficientes e `TUNE SAVE` os grava. Canais sem modelo usam a velocidade filtrada do encoder.

A conclusão dos movimentos angulares considera a tolerância nominal de 2° com uma margem de meia contagem do encoder. Com 574 contagens por volta, a faixa efetiva é de cerca de ±2,31°.

## Programar em blocos ou Lua

1. Configure os canais, os lados e os diâmetros das rodas em **Modelagem 3D → Motores**. A odometria e os blocos de movimento usam **22 mm** por padrão (6,91 cm por volta), inclusive em projetos antigos sem diâmetro definido. Se a roda instalada tiver 32 mm, selecione esse valor no canal correspondente. A distância entre os centros das rodas vem do modelo 3D.
2. Monte o programa abaixo de **Ao iniciar**. **Executar** gera Lua e envia o texto ao ESP32. A aba **Código Lua** permite editar, gerar novamente dos blocos ou escrever outro programa. Os blocos de repetição e chamadas de funções são expandidos na geração do Lua.
3. Em **Programas na memória do ESP32**, atualize a lista, escolha um espaço, dê um nome e grave. **Carregar** abre uma cópia no editor. **Executar salvo** pede ao firmware que execute o conteúdo do espaço selecionado. A flash oferece oito espaços de até 16 KiB por programa e mantém os textos após reiniciar.
4. **Parar** interrompe o Lua e aguarda o PWM zerar. A perda da sessão Wi-Fi cancela o programa. A trajetória continua pelos encoders enquanto **Programação** estiver aberta. **Reiniciar pista** redefine a origem da odometria.

### API Lua do robô

```lua
-- Distância entre os centros das rodas em cm, seguida dos diâmetros M1 a M4.
-- Positivo: esquerda. Negativo: direita. Zero: fora da tração.
robo.configurar(11.24, 2.2, 0, 0, -2.2)
robo.avancar(10, 80)  -- cm e RPM; distância negativa recua
robo.girar(45, 80)   -- graus e RPM; ângulo positivo vira à direita
local graus, rpm, contagens = robo.encoder(1)
if math.abs(graus) > 0 then
  robo.luz(0, 24, 0)
end
robo.esperar(0.25)
```

- `robo.motor_rpm(motor, rpm, segundos)` e `robo.motor_pwm(motor, pwm, segundos)` acionam um canal pelo tempo informado. RPM pode ir de −750 a −50 ou de 50 a 750. PWM aceita inteiros de −100 a 100. A duração fica entre 0,1 e 10 s.
- `robo.motor_angulo(motor, graus)`, `robo.motor_incremento(motor, graus)` e `robo.motor_cm(motor, cm)` executam movimentos por posição absoluta, relativa ou distância relativa de uma roda.
- O bloco **Definir ângulo absoluto** gera `robo.definir_angulo(motor, graus)`. O próximo bloco roda assim que o alvo é atualizado. Use **Esperar** após o bloco para dar tempo ao motor. O controle do alvo termina com o programa, com **Parar** ou ao iniciar um movimento que aguarda a conclusão.
- O bloco **Desabilitar controle de posição** gera `robo.desabilitar_posicao(motor)` e libera o canal selecionado do alvo angular.
- Em movimentos com conclusão, escolha **roda livre**, **frear** ou **reter posição**. Em Lua, passe `"livre"`, `"freio"` ou `"reter"` como último argumento, inclusive em cada entrada de `robo.lote`. Freio e retenção ficam ativos durante a execução, até outro movimento ou o fim do programa. **Parar** libera as saídas imediatamente.
- `robo.lote{[1]={"rpm", 80, 0.5}, [4]={"rpm", 80, 0.5}}` inicia os canais juntos e aguarda a conclusão. Os modos são `rpm`, `pwm`, `angulo`, `incremento` e `cm`. Lotes sucessivos esperam o anterior concluir.
- `robo.encoder(motor)` devolve graus, RPM e contagem assinada. `robo.luz(r, g, b)` recebe canais RGB de 0 a 255. `robo.esperar(segundos)` aceita até 60 s por chamada.
- A VM usa Lua 5.4.9 e recebe código-fonte. Estão disponíveis operações básicas, `math`, `table`, `string` e `utf8`. O ambiente da placa não expõe arquivos, processos, rede, módulos externos nem depurador Lua. O tempo total de execução é limitado a 180 s.

## Compilar e gravar

Com o ESP-IDF 5.3 ativo, selecione a interface do controlador em **Open-RDK Lite** no `menuconfig`. A ponte CH343 opera a 512000 baud. Substitua `COM33` pela porta da sua placa no Windows. A primeira atualização para Lua grava também a tabela de partições e preserva a posição da NVS de rede e calibração.

```powershell
idf.py -C firmware menuconfig
idf.py -C firmware build
idf.py -C firmware -p COM33 flash
```

## Validação local

Os testes de interface usam o Chrome e o HTML produzido por `npm --prefix web run build`.

```powershell
npm --prefix web test
npm --prefix web run test:bridge
npm --prefix web run test:ui
cargo test --manifest-path panel/Cargo.toml --locked
```

Os testes que exigem a placa física são opcionais. [Ensaios com o robô](web/README.md#executar-lua-no-robô-via-wi-fi)

## Interface Open-RDK

A placa se identifica como `traction_module` (0x11). O exemplo em `examples/demo.py` usa o SDK para consultar os encoders e a IMU. Com `--motor`, também faz um ensaio de meio segundo. [Open-RDK](https://github.com/Mr-SweetRice/Open-RDK) · [Exemplo em Python](examples/demo.py)

## Pinout de referência

**Esta seção descreve a montagem DevKit usada pelo firmware atual.** A PCB em [hardware/](hardware/) tem diferenças de GPIO, IMU e alimentação. Consulte a [comparação de integração](CONTEXTO_PROJETO.md#diferenças-entre-pcb-e-firmware-atual) antes de adaptar ou gravar o firmware na PCB.

A pinagem do firmware usa a **ESP32-S3-DevKitC-1 v1.1** como referência. Para a
DevKitC-1 v1.0, configure o RGB no GPIO48. Confira a identificação de outra
placa antes de ligar. [Guia da Espressif](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide_v1.1.html)

| Dispositivo | Sinal | GPIO do ESP32-S3 |
| --- | --- | --- |
| DRV8833 1, ponte A (M1) | AIN1 / AIN2 | 4 / 5 |
| DRV8833 1, ponte B (M2) | BIN1 / BIN2 | 6 / 7 |
| DRV8833 2, ponte A (M3) | AIN1 / AIN2 | 8 / 9 |
| DRV8833 2, ponte B (M4) | BIN1 / BIN2 | 14 / 15 |
| Encoder M1 | A / B | 12 / 13 |
| Encoder M2 | A / B | 10 / 11 |
| Encoder M3 | A / B | 16 / 17 |
| Encoder M4 | A / B | 18 / 21 |
| Ambos os DRV8833 | nSLEEP | 47 |
| MPU6050 | SDA / SCL | 1 / 2 |
| LED integrado | Dados WS2812, ordem GRB | 38 na v1.1 ou 48 na v1.0 |
| USB nativa | D− / D+ | 19 / 20 |
| Ponte USB-UART | TX0 / RX0 no ESP32-S3 | 43 / 44 |

Ligue cada motor aos terminais OUT da ponte correspondente. O VM dos
DRV8833 recebe a fonte dos motores, dentro de 2,7 a 10,8 V e compatível
com a tensão e corrente de partida dos motores. Use GND comum. Em módulos
com nSLEEP exposto e sem pull-up, ligue um resistor de 10 kΩ do sinal ao
GND para mantê-lo baixo durante o reset. Confira o circuito de nSLEEP do
módulo antes de ligar o GPIO47. [Datasheet do DRV8833](https://www.ti.com/lit/ds/symlink/drv8833.pdf)

Mantenha A/B, SDA e SCL em nível lógico de 3,3 V. Saídas A/B de coletor
aberto precisam de pull-ups para 3,3 V. Use adaptação de nível para sinais
A/B de 5 V. O firmware detecta o MPU6050 em 0x68 ou 0x69.

### Sensor de tensão da bateria (CH343)

Use o módulo passivo de 25 V com divisor interno de **30 kΩ / 7,5 kΩ**.
Confirme os resistores antes de ligar. O GPIO19 é usado como ADC apenas na
variante **USB-to-UART bridge**. Deixe o conector USB nativo desconectado
enquanto usar o sensor, pois nele GPIO19 é D−.

```text
Bateria +  -> borne VCC/+ do módulo
Bateria -  -> borne GND/- do módulo e GND do ESP32-S3
Saída S    -> resistor 10 kΩ -> nó ADC -> GPIO19
Nó ADC     -> resistor 10 kΩ -> GND
```

O divisor completo tem escala nominal 13:1. A 25 V na entrada, o GPIO recebe
cerca de 1,92 V. O terceiro pino do módulo, se marcado '+', fica livre nessa
ligação passiva. Nunca ligue a bateria diretamente ao ADC. Este circuito mede
a tensão da bateria. A alimentação VM do DRV8833 precisa respeitar 10,8 V.

O painel mostra a tensão em volts. No console, `GET BATTERY` retorna
`BAT,<milivolts>` ou `BAT,-1` quando a leitura está indisponível. Confira a
leitura com um multímetro na primeira montagem.

### Movimentos do Hub

`DEMO INFO` informa a versão do protocolo. `DEMO MOVE id m1 m2 ticks1 ticks2
pwm1 pwm2` inicia um alvo relativo para dois encoders e aceita direções
independentes para os sinais e as pontes. A resposta `OK` confirma o
recebimento. O controlador informa a conclusão por `DEMO POLL id` em
`D1,id,estado,c1,c2,c3,c4`. Considere um movimento concluído só quando
receber `DONE`. O ESP32 desliga cada canal ao alcançar o alvo e espera
estabilização dos encoders antes de confirmar. Sem progresso, por sentido
incompatível ou por perda de comunicação, zera as duas saídas. `TUNE STOP`
interrompe o movimento.

## Licença

O hardware, o firmware, o software, os scripts e a documentação originais usam a [Universal Permissive License 1.0](LICENSE). A [lista de obras abrangidas](lrgrwrks.txt) inclui a placa física e o sistema integrado. Você pode fabricar, modificar, distribuir e vender sem publicar suas alterações. O autor também permite omitir a atribuição para o material de sua titularidade, conforme o [NOTICE](NOTICE).

O Lua, as bibliotecas, as fontes e os modelos de terceiros mantêm seus próprios termos. Consulte os [avisos do hardware](hardware/THIRD_PARTY.md) e o [inventário de dependências](docs/dependency-licenses.csv).
