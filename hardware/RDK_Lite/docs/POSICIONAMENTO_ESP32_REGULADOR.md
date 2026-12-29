# Proposta de posicionamento — ESP32 e regulador 3,3 V

Arquivo: RDK_Lite_ESP32_Regulador_proposta.kicad_pcb.

A PCB temporária desapareceu durante a abertura e não foi localizado arquivo PCB salvo. A proposta usa a cópia automática do KiCad RDK_Lite-backups/RDK_Lite-2026-09-29_155814.zip, arquivo _autosave-RDK_Lite.kicad_pcb (702673 bytes), extraída sem modificar o backup. A confirmação do arquivo atual foi solicitada ao usuário e permanece pendente. A proposta não substitui uma PCB mais recente.

Foram organizados U9, U8, C62/C63/C64, C66/C68, C69, R54/R55, SW2/SW3 e R123/R124. O backup já não contém C67; não foi removido um componente nesta tarefa. Todos os 129 footprints e as conexões dos pads foram preservados. A comparação dos footprints fora do grupo selecionado não encontrou nenhuma alteração.

- WROOM na posição original, orientado com a antena voltada para a futura borda superior.
- C68 a aproximadamente 2,5 mm do pino 2; C66 ao lado, compartilhando a chegada de 3,3 V.
- R54/C69 próximos de EN; R55 próximo de GPIO0; botões RESET/BOOT na parte inferior.
- AMS1117 girado com a aba de saída 3,3 V voltada para C64 e o módulo; C62/C63 junto à entrada de 5 V.
- R123/R124 próximos dos pinos de strapping correspondentes.

Esta é uma organização de componentes; não é roteamento concluído. Onze segmentos antigos ligados a componentes movidos foram retirados para não deixar conexões em posições antigas. As demais trilhas foram preservadas. O cobre da aba do AMS1117 deverá ser 3,3 V (não GND), com área de dissipação a definir no roteamento. A PCB original não tem contorno fechado; nenhum contorno definitivo foi criado na proposta.

A imagem de conferência usa uma placa temporária contendo apenas este bloco e uma borda ilustrativa em y=56,05 mm, com a antena projetada para fora. Essa borda não foi aplicada à proposta. O contorno final deve respeitar a área de antena, os demais circuitos e as restrições mecânicas do projeto.

Validação da prévia: nenhuma sobreposição de courtyards, curto de pads, violação de clearance de cobre ou conflito de serigrafia após os ajustes. O DRC do recorte temporário ainda informa 12 furos do footprint WROOM menores que o mínimo padrão do projeto temporário e 14 avisos de biblioteca não configurada naquele diretório. Não constitui uma liberação para fabricação. O bloco permanece sem roteamento completo e a conectividade elétrica problemática dos encoders não foi alterada.

Referências oficiais (adaptação de princípios de posicionamento, não cópia exata da DevKit):
- https://docs.espressif.com/projects/esp-hardware-design-guidelines/en/latest/esp32s3/pcb-layout-design.html#general-principles-of-pcb-layout-for-modules-positioning-a-module-on-a-base-board
- https://dl.espressif.com/dl/schematics/SCH_ESP32-S3-DevKitC-1_V1.1_20221130.pdf
