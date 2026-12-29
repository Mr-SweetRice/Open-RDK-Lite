# Open-RDK Lite

Abra `RDK_Lite.kicad_pro` no KiCad 9. O [estado atual](STATUS_PROJETO.md) e a [revisão técnica de 19/10/2026](verification/Correcao_Parcial_2026-10-19/RELATORIO.md) descrevem a PCB salva. **Ela ainda não está liberada para fabricação:** faltam concluir o USB de dados, três vias dentro dos pads do ESP32 e a validação térmica/de corrente.

Se uma versão anterior da PCB estiver aberta no editor, feche sem salvar e reabra o projeto antes de fazer novas alterações.

Encoders: A/B dos quatro motores chegam diretamente ao ESP32. Condicionamento e pull-ups de 3,3 V ficam na placa do motor. Pinagem do conector: 1 motor A, 2 alimentação 3V3, 3 encoder A, 4 encoder B, 5 GND, 6 motor B.
