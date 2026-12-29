# Materiais de terceiros no hardware

A UPL-1.0 cobre as contribuições originais do hardware. Não altera a licença dos materiais abaixo. Os avisos individuais nos arquivos prevalecem sobre descrições gerais de procedência.

| Material | Termos e atribuição |
| --- | --- |
| Símbolos e footprints derivados das bibliotecas KiCad, inclusive na biblioteca local `RDK_Lite` | CC-BY-SA-4.0 com a exceção para projetos eletrônicos do KiCad. Avisos preservados em [símbolos](RDK_Lite/docs/licencas/kicad-symbols-LICENSE.md) e [footprints](RDK_Lite/docs/licencas/kicad-footprints-LICENSE.md). A exceção não elimina as obrigações da redistribuição das bibliotecas como coleção. |
| Modelos 3D comunitários KiCad | Aviso geral em [kicad-packages3d-LICENSE.md](RDK_Lite/docs/licencas/kicad-packages3d-LICENSE.md), com identificação de autores e termos específicos nos cabeçalhos dos modelos. |
| Modelos legados KiCad StepUp `Diode_SMD__D_SMA.step`, `Diode_SMD__D_SMB.step`, `Package_TO_SOT_SMD__TDSON-8-1.step`, `Package_DFN_QFN__DFN-8-1EP_3x3mm_P0.65mm_EP1.55x2.4mm.step` e `Package_DFN_QFN__WQFN-38-1EP_5x7mm_P0.5mm_EP3.15x5.15mm.step` | GPL-3.0-or-later com a exceção de incorporação em projetos preservada no cabeçalho de cada arquivo. Incluída uma cópia da [GPL v3](RDK_Lite/docs/licencas/GPL-3.0.txt). |
| `HRO_TYPE-C-31-M-12_DETAILED.step`, procedente de Keebio | MIT, Copyright (c) 2018 Keebio. [Texto integral](RDK_Lite/docs/licencas/keebio-MIT-LICENSE.txt); [origem](https://github.com/keebio/Keebio-Parts.pretty). |
| Modelo `AMASS_XT30PW-M_DETAILED.step` de [mjbots/moteus](https://github.com/mjbots/moteus/blob/main/hw/c1/3d/XT30PW-M.step) | [Apache-2.0](RDK_Lite/libraries/3dmodels/licenses/moteus-Apache-2.0.txt). |
| Desenho XT30 AMASS em `RDK_Lite/verification/Validacao_PCB_2026-10-03/fontes/` | Documento de referência do fabricante, com seus avisos originais; não é contribuição original licenciada sob UPL-1.0. |

A procedência e a qualidade declaradas dos modelos estão registradas em [modelos_3d.json](RDK_Lite/docs/modelos_3d.json), [model_overrides.json](RDK_Lite/docs/model_overrides.json) e [MODELOS_3D_CORRIGIDOS.md](RDK_Lite/docs/MODELOS_3D_CORRIGIDOS.md). Modelos aproximados não equivalem a desenhos homologados pelos fabricantes.

Os scripts originais de automação e auditoria em `RDK_Lite/scripts/` e `RDK_Lite/verification/` são software sob [UPL-1.0](../LICENSE). Firmware, Hub, painel e outras dependências do repositório mantêm os termos descritos no [NOTICE principal](../NOTICE).
