# Correção de potência, polaridade e serigrafia — 03/10/2026

**Correções aplicadas; validação de fabricação ainda pendente.** ERC e DRC sem ocorrências, mas isso não certifica corrente, temperatura ou integridade do USB. A nova orientação do usuário foi incorporada: **USB sozinho será usado para lógica, sem acionamento dos servos**. Não foi criado desligamento automático da alimentação dos servos.

## Alterações entregues

- XT30 J4: **pino 2 positivo → SW1.2; pino 1 → GND**, alinhados às marcações +/− do footprint AMASS instalado. Símbolo específico `XT30PW_M_Polarized` adicionado à biblioteca local; esquemático e cobre atualizados juntos. O conector não mudou de posição. O símbolo genérico não foi alterado para outros conectores.
- Nova rota entre o positivo do XT30 e a chave. Reforços locais de cobre nas duas faces para entrada da bateria, VBAT_SYSTEM, VM_MOTOR, saída do buck, diodo/fusível e tronco dos servos. Os reforços contornam os afastamentos das demais redes e não substituem o plano GND geral.
- **68 vias novas de potência/dissipação**: 11 na entrada do XT30, 14 em VBAT_SYSTEM, 8 em VM_MOTOR, 17 na saída do buck, 8 no caminho comum após os diodos, 7 em 5V_SERVO e 3 na área de dissipação 3V3. Cobre/furo 0,60/0,30 mm nessas vias.
- Área de dissipação para o **AMS1117 mantido**, ligada corretamente à saída **3V3**, e reforço de cobre no diodo D9. A aba do AMS1117 não foi ligada ao GND.
- Reconexão dos retornos GND afetados pelos reforços, remoção de vias órfãs e fusão de furos excessivamente próximos. GND preenchido e conectado nas duas faces; região da antena preservada.
- Duas vias novas de GND junto ao percurso USB, além dos retornos anteriores. A geometria e as vias de sinal USB permanecem como na versão anterior. As tentativas de alterar o percurso não foram incorporadas porque não produziram uma solução validada.
- Ajuste de 65 referências de serigrafia e da legenda OFF, mantendo todos os componentes no lugar. Os 100 avisos anteriores de serigrafia foram eliminados sem exclusões de DRC.
- BOM e nota de F2 corrigidas: removida a alegação de proteção por TPS2121, que não existe mais no circuito.

## Verificação do resultado

| Verificação | Resultado |
|---|---|
| ERC KiCad 9.0.7 | 0 ocorrências |
| DRC KiCad 9.0.7 | 0 erros e 0 avisos |
| Conexões abertas | 0 |
| Correspondência PCB/esquemático | 0 divergências |
| Componentes | 107; UUID, posição e rotação preservados em todos |
| Camadas de cobre | 2 |
| Regras do projeto | Preservadas; nenhuma nova exclusão de DRC |
| SHA-256 da PCB | `91851b618bf85432664e29b4e09b7c54482e3de38b69ddacad55c132c078e372` |

Arquivos de evidência: `drc.json`, `erc.json`, `audit.json`, `baseline.json`, `netlist.xml`, `usb_and_polarity.json`, `F_Cu.svg` e `02_Bateria.svg`.

## O que permanece em aberto

**USB:** a continuidade elétrica passa; a referência na face oposta ainda é fragmentada. A amostragem do centro das trilhas permanece em aproximadamente 49,36% para D+ e 57,73% para D−, como na validação anterior. As duas vias adicionais melhoram as opções de retorno, mas **não resolvem a referência contínua nem comprovam 90 Ω**. Ainda falta definir a geometria e concluir o trajeto do par com a construção real da fábrica; a pergunta sobre fábrica/espessura/cobre está pendente. Não apresentar este item como corrigido.

**Desacoplamento:** nenhum capacitor foi movido, respeitando a restrição de posicionamento. Permanecem as distâncias registradas na validação anterior, em particular C103–D3 de 21,95 mm. A pergunta sobre permitir mover apenas os capacitores críticos continua pendente; sem essa decisão, não foi alterada a montagem.

**Corrente e térmica:** os reforços ampliam a seção de cobre e criam caminhos em paralelo. Os contornos iniciais dos reforços usam até 3,6 mm para bateria, 2,5 mm para motores e 2,0 mm para 5 V, mas o preenchimento é recortado por pads, outras redes e retornos GND. Esses números **não são larguras mínimas garantidas em todo o caminho**. Não foi executada simulação térmica/distribuição de corrente nem ensaio em carga. Faltam correntes reais de partida/travamento dos motores e carga simultânea para fechar essa validação. Permanecem os limites da chave, dos fusíveis, de D9 e do AMS1117 descritos no relatório anterior.

**Uso USB:** a exigência de funcionar com seis servos acionados somente pelo USB deixa de fazer parte do escopo por decisão do usuário. Os conectores ainda estão eletricamente na linha comum de 5 V; a restrição é de uso/firmware. Não foram incluídos CI seletor, limitador de servos, MOSFET, PD, carregador ou BMS. Os motores continuam alimentados somente pela bateria.

**XT30 físico:** a inconsistência dos arquivos foi corrigida segundo a polaridade da biblioteca instalada. A peça efetivamente comprada ainda deve coincidir com esse footprint e sua polaridade moldada; não houve inspeção de peça física.

## Arquivos e retomada

Projeto principal: `../../RDK_Lite.kicad_pro`. PCB principal: `../../RDK_Lite.kicad_pcb`. Esquemático alterado: `../../02_Bateria.kicad_sch`. Biblioteca: `../../libraries/RDK_Lite.kicad_sym`.

Backup anterior à alteração: `../../docs/historico_Antes_Correcao_Potencia_2026-10-03/`. A versão de entrada foi a PCB salva pelo usuário com SHA-256 `8312568d7d35017dae1d25957bfbedc5a60427e6348466580de630533476176e`; ela foi preservada integralmente no backup.

Se o KiCad ainda estiver com a versão anterior aberta, feche sem salvar e reabra o projeto. PDFs e relatórios de revisão N anteriores são históricos e não incorporam a nova numeração de J4. O esquemático editável e o SVG da folha de bateria deste relatório são as referências atuais.
