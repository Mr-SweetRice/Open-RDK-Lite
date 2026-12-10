# Open-RDK Lite · Arquitetura e uso de recursos

Medição em 9 de dezembro de 2026 no ESP32-S3 com ESP-IDF 5.3, Lua 5.4.9, interface CH343 e Hub local via Wi-Fi. O ensaio de referência da arquitetura usou M1 e M4 com as rodas suspensas, 574 contagens por volta, diâmetro de 3,2 cm e 11,24 cm entre os centros das rodas. A calibração mais recente está na seção **Calibração do M1** e aciona apenas esse canal.

## Fluxo do sistema

```text
Blocos → código-fonte Lua ─┐
Editor Lua ────────────────┼─ Hub Web → ponte local → firmware
                           │                           ├─ flash NVS · até 8 programas
Ajuste de motores ─────────┘                           └─ VM Lua → execução → controle → motores
Odometria e Debug ← telemetria dos encoders ←─────────────────────────────────────────┘
```

A ponte roda no computador e guarda a chave local. O Hub completo inclui Blockly, WebGL e as malhas da modelagem e o HTML produzido ocupa cerca de 10,49 MiB. O ESP32 mantém o código Lua, a calibração e os dados de controle. O firmware calcula os alvos das rodas, reduz o RPM perto do alvo e aplica o freio usando os encoders.

Os comandos dos blocos viram chamadas Lua. A VM interpreta o código e encaminha lotes de movimento. A tarefa de execução acompanha limites, conclusão e freio. O controle dos motores lê os encoders, corrige o PWM e publica a amostra a cada 2 ms (500 Hz nominais). O filtro da medição de velocidade neste ensaio usou um corte de 8 Hz. A GUI continua a receber medições enquanto nenhuma sequência está em execução. A estimativa de posição e ângulo depende da geometria e dos encoders.

| Tarefa | Núcleo | Prioridade | Pilha reservada | Responsabilidade |
| --- | ---: | ---: | ---: | --- |
| `motors` | 0 | 8 | 4.096 B | Lê os encoders, coordena os quatro canais e publica amostras |
| `motor1` a `motor4` | 0 | 8 | 3.072 B por canal | Calculam PID, PWM e freio de cada motor |
| `execution` | 0 | 7 | 4.096 B | Arbitra os lotes, acompanha a posição e encerra movimentos |
| `mpu6050` | 0 | 4 | 4.096 B | Consulta a IMU a cada 50 ms |
| `lua_vm` | 0 | 3 | 10.240 B | Interpreta o código e submete movimentos com prioridade inferior à do controle |
| `rdk_link` | 1 | 6 | 7.168 B | Atende USB/TCP, envia telemetria e acessa a biblioteca NVS |
| Rádio Wi-Fi do ESP-IDF | 1 | ESP-IDF | ESP-IDF | Rede do controlador |

## Flash e RAM antes da calibração do M1

| Recurso | Valor |
| --- | ---: |
| Binário gravado | 1.039.984 B |
| Partição de aplicação | 1.507.328 B |
| Ocupação da aplicação | 69,0% |
| Espaço livre na partição de aplicação | 467.344 B |
| Partição NVS de programas Lua | 262.144 B |
| Tamanho de código-fonte por espaço | Até 16.384 B |
| Pilhas reservadas para as tarefas do aplicativo | 41.984 B |
| Limite do alocador da VM Lua | 57.344 B |
| Pico do alocador no ensaio de carga | 11.031 B |
| Heap interno livre com telemetria, VM ociosa | 173.980 B |
| Heap interno livre durante o ensaio de carga Lua | 161.968 B |
| Mínimo de heap interno livre observado desde o boot | 158.656 B |
| Maior bloco livre durante o ensaio de carga Lua | 98.304 B |

A aplicação anterior ao Lua tinha 880.384 B. A diferença medida entre os binários é de 159.600 B. A tabela mantém o endereço da partição NVS de rede, configuração e calibração. A partição de programas é separada da NVS original.

## CPU e pilha medidas

As tabelas desta seção registram a versão anterior do controle a 500 Hz. Os resultados do perfil atual estão em **Calibração do M1**.

Janela de 3,22 s com telemetria e VM ociosa e janela de 3,21 s com telemetria e um laço aritmético Lua contínuo, sem acionar motores. O tempo de cada tarefa é a diferença de contadores FreeRTOS dividida pelo tempo decorrido. Os percentuais são relativos a um núcleo. A pilha livre é o mínimo observado desde o boot.

| Tarefa | CPU ociosa | CPU com Lua em carga | Pilha livre mínima |
| --- | ---: | ---: | ---: |
| `motors` | 4,36% | 4,54% | 2.480 B |
| `motor1` a `motor4` somados | 3,92% | 3,98% | 2.192 B no canal com menor folga |
| `execution` | 0,22% | 0,23% | 3.376 B |
| `lua_vm` | 0,00% | 80,05% | 7.320 B |
| `mpu6050` | 1,06% | 1,09% | 3.032 B |
| `rdk_link` | 3,06% | 3,43% | 3.304 B |
| Núcleo 0 ocioso | 89,17% | 8,87% | — |
| Núcleo 1 ocioso | 94,65% | 94,16% | — |

A taxa média medida foi de 500 Hz nas duas janelas e durante o avanço e o giro. Nenhum dos ciclos dessas janelas gastou 2 ms ou mais entre o início do controle e a preparação da amostra. Antes da primeira janela, os máximos acumulados desde o boot já eram de 20,92 ms entre inícios de ciclos e 3,20 ms de trabalho em um único ciclo. Esses máximos ficaram iguais até o fim dos ensaios. Um teste que excedeu a memória da VM retornou erro e um segundo programa executou normalmente. [Lua 5.4](https://www.lua.org/manual/5.4/manual.html) · [Tarefas e SMP no ESP-IDF 5.3](https://docs.espressif.com/projects/esp-idf/en/v5.3/esp32s3/api-reference/system/freertos_idf.html)

Para repetir a medição, libere a sessão de controle do robô e execute `node web/scripts/rdk-resource-check.mjs` na raiz. O ensaio mede `SYS PERF`, `SYS TASK` e `SYS CONTROL` e usa um laço Lua sem movimento.

## Resultados de bancada

- Com o controle a 500 Hz, o comando de 10 cm a 80 RPM registrou **9,81 cm** em cada roda pelos encoders.
- No giro de 45°, M1 indicou **+4,57 cm**, M4 **−4,24 cm** e a odometria estimou **44,91°**. Com as rodas suspensas, esses valores representam a rotação medida nas rodas. O ensaio a 500 Hz terminou com PWM zero nos quatro canais.
- Dois programas distintos foram gravados em espaços vazios. Os textos foram relidos depois de reiniciar e atualizar o firmware, e o programa de lógica gravado foi executado da flash. Um programa no limite de 16.384 B também foi gravado e relido byte a byte. Os espaços de teste foram liberados ao final.
- O Hub reportou um erro de sintaxe com a linha do Lua. **Parar** interrompeu M4 durante um movimento por RPM e confirmou PWM zero nos quatro canais. O painel Web leu a configuração, enviou referência de 80 RPM a M1 e encerrou o ensaio. Durante os ensaios de Lua, M2 e M3 receberam PWM zero.
- Passaram 116 testes do aplicativo, 7 testes da ponte, 20 testes de interface e 2 testes de interface com o robô físico. A suíte física cobriu repetição, funções, luz, avanço, ré, giro, parada e nova execução.

## Calibração do M1

### Medição e filtros

Uma tarefa `encoders` no núcleo 0 lê os quatro PCNTs a cada 2 ms (500 Hz) e publica a leitura por fila. A tarefa `motors` recebe a última leitura na frequência de controle selecionada. A leitura usa prioridade 9 e o controle usa prioridade 8. O controlador Wi-Fi e a interpretação Lua mantêm suas respectivas tarefas.

O filtro de hardware do PCNT descarta pulsos abaixo de 1 µs. A posição vem diretamente da contagem em quadratura. A velocidade é estimada pela variação da contagem e filtrada em software. Com 574 contagens por volta, um pulso em 2 ms equivale a 52,3 RPM na estimativa instantânea. Uma janela móvel de 8 ms reduz esse incremento a 13,1 RPM. A contrapartida é o atraso introduzido pela janela. Por isso a janela e o passa-baixas foram escolhidos com ensaios de degrau, e o termo derivativo da posição usa a velocidade filtrada. [PCNT do ESP32-S3](https://docs.espressif.com/projects/esp-idf/en/release-v5.3/esp32s3/api-reference/peripherals/pcnt.html) · [Estudo de quantização em estimativas por encoder incremental](https://pmc.ncbi.nlm.nih.gov/articles/PMC6210563/)

### Frequência do controle

Os primeiros ensaios compararam 100, 125, 250 e 500 Hz com a mesma amostragem e os mesmos ganhos. Nessa rodada, 500 Hz respondeu melhor aos degraus. Após ajustar os ganhos e o filtro, repetimos a comparação em 250 e 500 Hz com degraus de +80, −80, +160 e −260 RPM. O tempo de acomodação usa a banda de ±5% da referência, com um mínimo de ±5 RPM. O consumo de controle é a soma da tarefa coordenadora e das quatro tarefas de saída, em percentual de um núcleo. [Definições de resposta ao degrau](https://www.mathworks.com/help/control/ref/dynamicsystem.stepinfo.html)

| Configuração testada | Tempo médio até 90% | Acomodação média | Pico acima da referência de −260 RPM | CPU de controle | CPU da leitura |
| --- | ---: | ---: | ---: | ---: | ---: |
| 500 Hz, PI com janela de 2 ms | 174 ms | 309 ms | 41,4 RPM | 11,36% | 4,46% |
| **250 Hz, PID com janela de 8 ms** | **169 ms** | **373 ms** | **16,9 RPM** | **6,30%** | **4,16%** |

O perfil de 250 Hz manteve o tempo médio de subida nessa comparação, reduziu o pico no degrau maior e consumiu cerca de 45% menos CPU nas tarefas de controle. A leitura continua em 500 Hz. Durante as duas janelas da tabela, nenhum ciclo de controle excedeu o orçamento de processamento.

### Ganhos gravados

| Malha do M1 | Kp | Ki | Kd |
| --- | ---: | ---: | ---: |
| Velocidade | 0,42 | 3,10 | 0,004 |
| Posição | 1,35 | 0,50 | 0,09 |

Passa-baixas de 8 Hz com janela de contagem de 8 ms. O perfil geral permanece ativo nos demais canais. O M1 mantém a compensação de zona morta de 45% para posição. Ao entrar na faixa de retenção em baixa velocidade, o firmware aplica o freio e zera o PWM de acionamento.

Nos ensaios de posição de 45°, −90°, 180°, −180° e 360°, o erro final ficou entre 0° e 2°. O maior pico acima do ângulo pedido foi de 1° e a acomodação ficou entre 272 e 472 ms na faixa de ±3°. A medição é do encoder com o motor suspenso. Carga, batentes e atrito no solo podem alterar a resposta.

Na validação da velocidade, o erro médio na parte final de cada degrau foi de até 0,70 RPM para as referências de +80, −80, +160, −260, +400 e +650 RPM. O ensaio de +80 RPM chegou a 90% da referência em 220 ms e entrou na faixa de acomodação em 244 ms.

### Teto de velocidade

O firmware rejeita referências diretas ao M1 acima de ±750 RPM. A aproximação usa rampa e referência interna de até 725 RPM para reservar margem para o transitório. Um filtro de 20 Hz separado alimenta a proteção que limita o PWM e aplica o freio ao atingir o teto. Em quatro degraus com referência de ±750 RPM, o pico com a telemetria filtrada foi de 735,24 RPM. O maior valor pela variação da contagem em janelas de pelo menos 38 ms foi de 749,00 RPM. A velocidade ao fim dos degraus ficou em torno de 725 RPM, com desvio-padrão de 1,65 a 2,03 RPM.

No ensaio final desse teto, a taxa medida foi de 250 Hz, as tarefas de controle somaram 5,90% de um núcleo e a leitura dos encoders usou 3,92%. A nova imagem de firmware ocupa 1.042.960 B. Após reiniciar a placa, o perfil individual e as duas frequências foram relidos. O ensaio pela execução normal em Lua completou 160 RPM e uma sequência de +90° e −90° no M1. Os quatro canais terminaram com PWM zero.
