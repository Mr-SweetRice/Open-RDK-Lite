# Verificação da publicação — 28/12/2026

Ferramenta: KiCad CLI **9.0.7**. Arquivos conferidos após a organização em `hardware/RDK_Lite/`.

## Resultados

| Verificação | Resultado |
| --- | --- |
| ERC do esquemático hierárquico | 0 ocorrências. |
| Erros DRC | 0. |
| Conexões abertas | 0. |
| Divergências PCB/esquemático | 0. |
| Avisos DRC | 100: 59 `silk_overlap`, 36 `silk_over_copper`, 5 `silk_edge_clearance`. |
| Referências de modelos 3D na PCB e footprints locais | 159 verificadas; nenhum arquivo ausente. |
| Comparação dos arquivos importados com a origem local | Apenas o caminho de plotagem da PCB foi alterado, de absoluto para `Output`. |

Evidências: [drc.json](drc.json) e [erc.json](erc.json). A verificação também conferiu a existência das folhas hierárquicas referenciadas pelo esquemático principal. O retorno do processo CLI sozinho não foi tratado como aprovação: os resultados JSON foram inspecionados.

PCB local de origem, SHA-256:
`640748deeefbbc52a1f063dd0424191b8ff9aa3daabb2ac5f245fcb55bf83909`.

PCB publicada com caminho de plotagem relativo, SHA-256:
`b606ee284b48ec9c3323d377805a1a7102000fe2378a105ff2434f0cf47ce28e`.

Não houve alteração de componentes, redes, posicionamento, contorno ou roteamento. A diferença de hash decorre exclusivamente da configuração do diretório de plotagem.

## Limites

Esta verificação confirma a integridade da importação e reproduz os resultados DRC/ERC anteriores. **Não libera a placa para fabricação.** Permanecem as pendências de USB, vias em pads e potência descritas no [relatório de 19/10/2026](../Correcao_Parcial_2026-10-19/RELATORIO.md).

Não foram feitos ensaios físicos, simulação térmica nem adaptação do firmware. As diferenças entre o firmware DevKit e a PCB estão documentadas no [contexto do projeto](../../../../CONTEXTO_PROJETO.md#diferenças-entre-pcb-e-firmware-atual). Os hashes dos relatórios históricos se referem às revisões e aos arquivos originais indicados neles.
