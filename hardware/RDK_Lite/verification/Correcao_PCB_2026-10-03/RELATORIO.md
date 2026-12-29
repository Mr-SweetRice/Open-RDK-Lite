# Correção da PCB — 03/10/2026

As correções foram aplicadas em `RDK_Lite.kicad_pcb`. Os **107 componentes mantiveram exatamente UUID, posição e rotação**. Esquemático, BOM e componentes não foram alterados. O USB permaneceu na posição original.

## Verificação do arquivo salvo

| Verificação KiCad 9.0.7 | Resultado |
|---|---:|
| Erros de DRC | 0 |
| Ligações abertas | 0 |
| Divergências com o esquemático | 0 |
| Avisos de serigrafia | 100 |
| Componentes movidos | 0 |
| Zonas de cobre GND | 2, uma por face |
| Vias GND | 135 |

Os avisos restantes são 59 sobreposições de serigrafia, 36 sobreposições serigrafia/cobre e 5 afastamentos serigrafia/borda. Não foram ocultados nem excluídos das regras. `drc.json` contém as ocorrências; `manifest.json` identifica o arquivo por SHA-256.

Na revisão de entrada havia 77 erros de DRC, 117 avisos e 43 conexões abertas. O resultado atual verifica conectividade e geometria pelas regras do projeto; não certifica desempenho USB, capacidade de corrente ou temperatura.

## Alterações aplicadas

- Removidos curtos de 3V3 com os sinais ENC2_B, ENC3_A e ENC4_B. Comandos dos motores e oito canais dos encoders foram roteados individualmente.
- Corrigidas as seis vias com furo de 1 mm e cobre de 0,5 mm. Eliminadas duplicatas e sobras de roteamento sem função.
- Completadas as conexões de alimentação, controle e GND, incluindo retornos da IMU e das pontes H. Ajustada uma transição de camada de M4_IN2 para permitir o retorno de C71.
- Preenchido cobre GND nas duas faces, ligado ao negativo da alimentação, com vias de interligação e remoção de ilhas desconectadas. Mantida a exclusão de cobre da antena do módulo. Permanecem apenas os vazios necessários aos afastamentos, furos e exclusões.
- Fechado o contorno aberto na lateral esquerda. A borda superior foi deslocada de y=70,0 para y=69,4 mm para preservar afastamentos sem mover componentes. Dimensão externa aproximada: 100 × 60,6 mm, com chanfros; esta não é uma placa de 50 × 50 mm.
- A regra mínima de diâmetro de via foi ajustada de 0,60 para 0,50 mm para manter vias de sinal de 0,50/0,25 mm, com anel de 0,125 mm. As vias fisicamente inválidas foram corrigidas separadamente. Confirmar estas dimensões com a fábrica escolhida.

## USB

D+ e D− foram refeitos com percurso principal paralelo em B.Cu, largura de 0,20 mm e separação nominal de 0,20 mm nesse percurso. Cada linha usa duas vias de 0,60/0,30 mm. Há desvios de geometria nas saídas dos pads e nas transições. As conexões são J1 A6/B6 → U9.14 (D+) e J1 A7/B7 → U9.13 (D−), sem abertos ou curtos no DRC.

A soma planar dos segmentos é 45,689 mm para D+ e 45,659 mm para D−. Esses valores incluem as pontes entre contatos duplicados do conector e excluem os percursos verticais; **não representam medição de skew elétrico**.

Foram adicionadas vias de retorno GND. As mais próximas das transições ficam aproximadamente a 0,90–2,55 mm, conforme `audit.json`.

**A impedância diferencial de 90 Ω não está validada.** Além de faltar a construção detalhada da fábrica, o GND na face oposta é interrompido por outras trilhas e pads. A amostragem do centro das trilhas, a cada aproximadamente 0,05 mm, encontra cobre GND oposto em 455/927 pontos de D+ e 535/927 pontos de D−. Isso não mede impedância, mas confirma que não se deve chamar essa referência de plano contínuo. Há cobre GND coplanar, porém o seu efeito não foi simulado. Obter referência contínua e geometria controlada pode exigir mudanças mais amplas no roteamento ou nas restrições de layout. O USB deve ser validado em protótipo.

## Desacoplamento e potência

As posições foram preservadas por solicitação do usuário. Consequentemente, permanecem as distâncias físicas já registradas na revisão de 02/10: C103–D3 ≈21,95 mm; C72/C77–VM das pontes ≈6,86/7,36 mm; C84/C85–U12 ≈6,85/6,68 mm. O cobre GND melhora os retornos, mas não substitui capacitores próximos dos pinos. O ESP32 é um módulo WROOM com desacoplamento interno; os capacitores externos atendem à alimentação da placa base.

A capacidade dos caminhos principais para a corrente simultânea de motores e servos permanece pendente de dimensionamento com espessura de cobre e elevação de temperatura admitida. Há estreitamentos de VBUS e vias individuais de alimentação; o fusível de 5 A ou de 6 A não comprova que trilhas/vias suportem essa corrente continuamente. Não foi feita análise térmica. A pendência anterior de conferência física da polaridade do XT30 também permanece.

Portanto, a conectividade e os erros geométricos foram corrigidos, mas **não liberar para fabricação como projeto de potência/USB já validado**. Resolver serigrafia, confirmação mecânica/polaridade, capacidade de corrente e validação USB antes da liberação.

## Arquivos e recuperação

- Projeto atual: `../../RDK_Lite.kicad_pro` e `../../RDK_Lite.kicad_pcb`.
- Backup original: `../../docs/historico_Antes_Correcao_PCB_2026-10-02/`.
- Revisão anterior: `../Revisao_PCB_2026-10-02/RELATORIO.md`.
- Evidências atuais: `drc.json`, `audit.json`, `manifest.json`, `F_Cu.svg`, `B_Cu.svg` e imagens PNG.

Reabra o arquivo atualizado no KiCad se havia uma cópia antiga aberta; não salve essa cópia por cima da atualização.
