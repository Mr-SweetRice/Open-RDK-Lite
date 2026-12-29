# Hardware — Open-RDK Lite

Projeto da controladora com ESP32-S3-WROOM-1-N8R2. Abra [RDK_Lite/RDK_Lite.kicad_pro](RDK_Lite/RDK_Lite.kicad_pro) no **KiCad 9**. Os símbolos, footprints e modelos 3D acompanham o projeto e usam `${KIPRJMOD}` nas referências das bibliotecas.

**Em desenvolvimento; não liberado para fabricação.** Consulte o [contexto do projeto](../CONTEXTO_PROJETO.md), o [estado da PCB](RDK_Lite/STATUS_PROJETO.md) e a [revisão técnica de 19/10/2026](RDK_Lite/verification/Correcao_Parcial_2026-10-19/RELATORIO.md). O firmware atual do repositório usa uma montagem DevKit com diferenças de pinagem e periféricos; a integração com esta PCB ainda precisa ser feita.

## Organização

| Caminho | Conteúdo |
| --- | --- |
| `RDK_Lite/*.kicad_pro`, `*.kicad_sch`, `*.kicad_pcb` | Projeto, esquemático hierárquico e PCB editáveis. O arquivo principal é sempre `RDK_Lite`. |
| `RDK_Lite/libraries/` | Biblioteca portátil de símbolos, footprints e modelos 3D; inclui também componentes de revisões anteriores. |
| `RDK_Lite/docs/` | BOM, mapa de GPIO, requisitos, decisões de engenharia e procedência dos modelos. |
| `RDK_Lite/verification/` | Evidências técnicas e relatórios históricos, identificados por revisão/data. |
| `RDK_Lite/scripts/` | Ferramentas históricas de geração e auditoria; veja as limitações abaixo. |
| [LICENSE](LICENSE) | CERN-OHL-P-2.0 para o hardware original. |
| [NOTICE](NOTICE) e [THIRD_PARTY.md](THIRD_PARTY.md) | Escopo da licença, atribuições e exceções de terceiros. |

## Abrir e verificar

Clone o repositório completo, abra o `.kicad_pro` e use o editor de esquemático ou PCB. Para conferir a cópia publicada, a partir da raiz do repositório:

```sh
mkdir -p /tmp/rdk-check
kicad-cli sch erc hardware/RDK_Lite/RDK_Lite.kicad_sch --format json -o /tmp/rdk-check/erc.json
kicad-cli pcb drc hardware/RDK_Lite/RDK_Lite.kicad_pcb --schematic-parity --format json -o /tmp/rdk-check/drc.json
```

A [verificação da publicação](RDK_Lite/verification/Publicacao_2026-12-28/RELATORIO.md) foi feita com KiCad 9.0.7. DRC/ERC não comprovam desempenho USB, capacidade de corrente ou dissipação térmica.

Os arquivos `build_project.py` e `layout_circuits.py` pertencem a revisões anteriores. Não são um processo de reconstrução da PCB atual. `verify_project.py` contém premissas antigas, inclusive a polaridade de J4, e não deve substituir a verificação nativa do KiCad. Alguns scripts e documentos citam snapshots locais antigos que não fazem parte desta publicação.

## Escopo da importação

Foram incluídos os arquivos editáveis, as bibliotecas locais completas, a documentação técnica e as evidências de revisão. Backups automáticos, locks, preferências pessoais do KiCad, propostas alternativas, STL derivado, PDFs de revisões antigas, cópias antigas completas do projeto e saídas de fabricação não foram incluídos. As cópias locais originais foram preservadas. A PCB anterior existente dentro do relatório de correção foi mantida como evidência histórica.

O diretório de plotagem salvo na PCB foi convertido de um caminho absoluto da máquina original para `Output`. Não houve alteração de circuito, posicionamento ou roteamento. Gere arquivos de fabricação somente após resolver as pendências e aprovar uma revisão específica.

## Licenciamento

Copyright 2026 Henrique Scander Coelho.

Os arquivos originais de projeto de hardware e sua documentação técnica nesta árvore são disponibilizados sob **CERN Open Hardware Licence Version 2 — Permissive**, identificador SPDX `CERN-OHL-P-2.0`, conforme [LICENSE](LICENSE). O hardware é fornecido sem garantias, nos termos dessa licença. Fonte: <https://github.com/Mr-SweetRice/Open-RDK-Lite/tree/main/hardware>.

Os scripts Python originais de automação e auditoria continuam sob a [Apache 2.0 do software](../LICENSE). Bibliotecas e referências de terceiros conservam seus próprios termos, descritos em [THIRD_PARTY.md](THIRD_PARTY.md); não são relicenciadas pela CERN-OHL-P. A distinção entre as variantes da licença pode ser consultada na [página oficial do CERN](https://cern-ohl.web.cern.ch/).
