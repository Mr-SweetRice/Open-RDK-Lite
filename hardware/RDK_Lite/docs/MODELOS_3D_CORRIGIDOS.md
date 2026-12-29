# Modelos 3D corrigidos

As caixas pretas eram modelos de envelope gerados como fallback quando os modelos não estavam instalados. Foram substituídas na biblioteca local e nos três footprints incorporados à PCB existente. Nenhum pad, net, trilha, via, posição ou rotação de footprint foi alterado. A revisão elétrica permanece I; não foi necessário regenerar o PDF do esquemático.

| Referência | Modelo | Ajuste do modelo no footprint (mm/graus) |
|---|---|---|
| J1 | HRO_TYPE-C-31-M-12_DETAILED.step | Offset -4,45 / -3,65 / 0; rotação -90 / 0 / 0 |
| J4 | AMASS_XT30PW-M_DETAILED.step | Offset -2,5 / 10 / 0; rotação -90 / 0 / 0 |
| J27 | OLED_096_GENERIC_4PIN_DETAILED.wrl; STEP equivalente disponível | Offset 0 / 0 / 0; rotação 0 / 0 / 0 |

USB-C: STEP detalhado do corpo do conector, distribuído por [Keebio](https://github.com/keebio/Keebio-Parts.pretty/blob/master/3dmodels/HRO%20%20TYPE-C-31-M-12.step); repositório MIT. XT30PW-M: STEP com corpo e contatos, distribuído por [mjbots](https://github.com/mjbots/moteus/blob/main/hw/c1/3d/XT30PW-M.step); repositório Apache-2.0. Cópias das licenças estão em libraries/3dmodels/licenses. São modelos comunitários, não certificação dimensional do fornecedor.

OLED: modelo genérico ilustrativo autorizado pelo usuário, criado em scripts/build_oled_3d.py com CadQuery. Placa nominal 27 x 27 x 1 mm; quatro pinos de passo 2,54 mm coincidem com o footprint atual. Inclui furos, placa azul, vidro, área ativa nominal 21,74 x 11,18 mm, flex, passivos traseiros e header. Não representa um SKU escolhido; confirmar largura, altura, furos, ordem elétrica dos pinos e altura de montagem com o módulo comprado. O gerador não acrescenta furos ou pads à PCB do controlador.

Os arquivos STEP foram importados e verificados como sólidos válidos. Prévia de cada footprint gerada com kicad-cli pcb render em uma base temporária de inspeção; essas bases não são projeto de PCB. Resultados em verification/MODELS_3D_AUDIT.json e verification/modelos_3d_corrigidos.png. Modelos e fontes em docs/modelos_3d.json; overrides permanentes em docs/model_overrides.json.

## Recarregar no KiCad

Reabra a PCB salva no disco e depois o visualizador 3D. Se ainda estiver em uma sessão antiga, evite sobrescrever o arquivo atualizado antes de recarregá-lo. Bibliotecas novas e modelos incorporados à PCB já foram atualizados; não é necessário reposicionar os componentes.

## Divergência elétrica encontrada, não alterada

O footprint do XT30 mostra + junto ao pad 2 em x=-5 mm, mas esse pad está ligado a GND. O pad 1 em x=0 está ligado a VBAT_RAW e fica junto à marca -. Esta observação foi enviada ao usuário separadamente. A polaridade física precisa ser conferida e a divergência resolvida antes de fabricar. Nenhuma conexão foi alterada no ajuste dos modelos.


## Chave geral e pontes H — correção adicional

SW1 JS102011SAQN: modelo VRML reconstruído em scripts/build_switch_3d.py, com corpo, atuador lateral, três terminais e dois pinos de localização. Base dimensional: https://www.ckswitches.com/media/1422/js.pdf, página 4. Modelo visual aproximado, não fornecido pelo fabricante.

U10/U11 DRV8833PWP: modelo STEP comunitário KiCad HTSSOP-16-1EP_4.4x5mm_P0.65mm_EP3.4x5mm, copiado da instalação local, com 16 terminais e pad térmico. A máscara e as vias térmicas permanecem no footprint original.

Somente referências de modelos nos dois footprints foram alteradas; os demais campos dos footprints foram comparados e preservados. model_overrides.json e o manifesto foram atualizados para impedir retorno aos envelopes. Renderização de conferência: verification/modelos_chave_pontes.png, feita com placa temporária fora do projeto. Nenhum arquivo .kicad_pcb foi encontrado no projeto nesta atualização. Para uma PCB já aberta ou salva em outro local, atualizar os footprints SW1/U10/U11 a partir da biblioteca do projeto.
