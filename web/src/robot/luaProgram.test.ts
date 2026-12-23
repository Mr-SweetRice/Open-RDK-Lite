import * as Blockly from "blockly/core";
import { expect, test } from "vitest";
import { generateLua } from "./luaProgram";
import { planProgram } from "./robotProgram";

test("repetição de ângulos absolutos gera apenas trocas de alvo em ordem", () => {
  const workspace = new Blockly.Workspace();
  try {
    const start = workspace.newBlock("rdk_start");
    const repeat = workspace.newBlock("rdk_repeat");
    repeat.setFieldValue(4, "TIMES");
    start.nextConnection!.connect(repeat.previousConnection!);
    let connection = repeat.getInput("DO")!.connection!;
    for (const angle of [90, 30, 180]) {
      const block = workspace.newBlock("rdk_motor_angle");
      block.setFieldValue("1", "MOTOR");
      block.setFieldValue(angle, "VALUE");
      connection.connect(block.previousConnection!);
      connection = block.nextConnection!;
    }
    const disable = workspace.newBlock("rdk_motor_position_off");
    disable.setFieldValue("1", "MOTOR");
    repeat.nextConnection!.connect(disable.previousConnection!);
    const pwm = workspace.newBlock("rdk_motor_pwm");
    pwm.setFieldValue("freio", "STOP");
    disable.nextConnection!.connect(pwm.previousConnection!);
    const position = workspace.newBlock("rdk_motor_add");
    position.setFieldValue("reter", "STOP");
    pwm.nextConnection!.connect(position.previousConnection!);
    const { script } = generateLua(planProgram(workspace), {
      track: 0,
      pwm: 40,
      wheels: [],
    });
    expect(
      script
        .trim()
        .split("\n")
        .slice(1)
        .map((line) => line.split("; ")[1]),
    ).toEqual([
      ...Array.from({ length: 4 }, () => [90, 30, 180])
        .flat()
        .map((angle) => `robo.definir_angulo(1, ${angle})`),
      "robo.desabilitar_posicao(1)",
      'robo.lote{[1]={"pwm", 20, 1, "freio"}}',
      'robo.lote{[1]={"incremento", 90, "reter"}}',
    ]);
  } finally {
    workspace.dispose();
  }
});
