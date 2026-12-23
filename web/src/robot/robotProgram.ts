import { driveRpm } from "../../shared/robotGeometry.json";
import * as Blockly from "blockly/core";
import * as ptBr from "blockly/msg/pt-br";

Blockly.setLocale(
  Object.fromEntries(
    Object.entries(ptBr).flatMap(([key, value]) =>
      typeof value === "string" ? [[key, value] as const] : [],
    ),
  ),
);

const categories = {
  Eventos: { color: "#826313", types: ["rdk_start"] },
  Movimento: { color: "#265bc2", types: ["rdk_move", "rdk_turn"] },
  Controle: { color: "#a34b16", types: ["rdk_wait", "rdk_repeat"] },
  Luz: { color: "#7147ad", types: ["rdk_light"] },
  Motores: {
    color: "#197265",
    types: [
      "rdk_motor_rpm",
      "rdk_motor_pwm",
      "rdk_motor_angle",
      "rdk_motor_position_off",
      "rdk_motor_add",
      "rdk_motor_cm",
    ],
  },
  Funções: { color: "#694db0", types: ["rdk_call", "rdk_function"] },
};

const numberField = (
  name: string,
  value: number,
  min: number,
  max: number,
  precision = 1,
) => ({ type: "field_number", name, value, min, max, precision });
const dropdown = (name: string, options: string[][]) => ({
  type: "field_dropdown",
  name,
  options,
});
const motorField = () =>
  dropdown(
    "MOTOR",
    [1, 2, 3, 4].map((n) => [`M${n}`, String(n)]),
  );
type StopMode = "livre" | "freio" | "reter";
const stopField = () =>
  dropdown("STOP", [
    ["roda livre", "livre"],
    ["frear", "freio"],
    ["reter posição", "reter"],
  ]);
const stopOf = (block: Blockly.Block): StopMode =>
  block.getFieldValue("STOP") ?? "livre";
const nameField = { type: "field_input", name: "NAME", text: "minha função" };
const motorBlocks = [
  {
    type: "rdk_motor_rpm",
    message0: "Girar motor %1 %2 a %3 RPM por %4 s e %5",
    args0: [
      motorField(),
      dropdown("SIGN", [
        ["positivo", "1"],
        ["negativo", "-1"],
      ]),
      numberField("VALUE", 100, 50, 750),
      numberField("SECONDS", 1, 0.1, 10, 0.1),
      stopField(),
    ],
  },
  {
    type: "rdk_motor_pwm",
    message0: "Girar motor %1 a %2 %% PWM por %3 s e %4",
    args0: [
      motorField(),
      numberField("VALUE", 20, -100, 100),
      numberField("SECONDS", 1, 0.1, 10, 0.1),
      stopField(),
    ],
  },
  {
    type: "rdk_motor_angle",
    message0: "Definir ângulo absoluto do motor %1 em %2°",
    args0: [motorField(), numberField("VALUE", 90, -36000, 36000, 0.1)],
  },
  {
    type: "rdk_motor_position_off",
    message0: "Desabilitar controle de posição do motor %1",
    args0: [motorField()],
  },
  {
    type: "rdk_motor_add",
    message0: "Adicionar %2° ao ângulo do motor %1 e %3",
    args0: [
      motorField(),
      numberField("VALUE", 90, -36000, 36000, 0.1),
      stopField(),
    ],
  },
  {
    type: "rdk_motor_cm",
    message0: "Girar motor %1 para percorrer %2 cm e %3",
    args0: [
      motorField(),
      numberField("VALUE", 10, -150, 150, 0.1),
      stopField(),
    ],
  },
];

Blockly.defineBlocksWithJsonArray([
  {
    type: "rdk_start",
    message0: "Ao iniciar",
    colour: categories.Eventos.color,
    nextStatement: null,
    hat: "cap",
  },
  {
    type: "rdk_move",
    message0: "%1 %2 cm a %3 RPM e %4",
    colour: categories.Movimento.color,
    args0: [
      dropdown("DIRECTION", [
        ["Avançar", "forward"],
        ["Recuar", "reverse"],
      ]),
      numberField("CM", 30, 5, 150),
      numberField("RPM", driveRpm.default, driveRpm.min, driveRpm.max),
      stopField(),
    ],
    previousStatement: null,
    nextStatement: null,
  },
  {
    type: "rdk_turn",
    message0: "Girar %1 %2° a %3 RPM e %4",
    colour: categories.Movimento.color,
    args0: [
      dropdown("DIRECTION", [
        ["à direita", "right"],
        ["à esquerda", "left"],
      ]),
      numberField("DEG", 90, 5, 360),
      numberField("RPM", driveRpm.default, driveRpm.min, driveRpm.max),
      stopField(),
    ],
    previousStatement: null,
    nextStatement: null,
  },
  {
    type: "rdk_wait",
    message0: "Esperar %1 s",
    colour: categories.Controle.color,
    args0: [numberField("SECONDS", 0.5, 0.1, 5, 0.1)],
    previousStatement: null,
    nextStatement: null,
  },
  {
    type: "rdk_repeat",
    message0: "Repetir %1 vezes",
    message1: "%1",
    args0: [numberField("TIMES", 4, 1, 20)],
    args1: [{ type: "input_statement", name: "DO" }],
    colour: categories.Controle.color,
    previousStatement: null,
    nextStatement: null,
  },
  {
    type: "rdk_light",
    message0: "Definir luz %1",
    colour: categories.Luz.color,
    args0: [
      dropdown("LIGHT", [
        ["ciano", "#26e2e9"],
        ["lima", "#c7f45b"],
        ["apagada", "off"],
      ]),
    ],
    previousStatement: null,
    nextStatement: null,
  },
  ...motorBlocks.map((block) => ({
    ...block,
    colour: categories.Motores.color,
    previousStatement: null,
    nextStatement: null,
  })),
  {
    type: "rdk_function",
    message0: "Definir função %1",
    args0: [nameField],
    message1: "%1",
    args1: [{ type: "input_statement", name: "DO" }],
    colour: categories.Funções.color,
  },
  {
    type: "rdk_call",
    message0: "Chamar função %1",
    args0: [nameField],
    colour: categories.Funções.color,
    previousStatement: null,
    nextStatement: null,
  },
]);

export const toolbox = (functions: boolean) => ({
  kind: "categoryToolbox",
  contents: Object.entries(categories)
    .filter(([name]) => !functions || name !== "Eventos")
    .map(([name, { color, types }]) => ({
      kind: "category",
      name,
      colour: color,
      contents: types
        .filter((type) => functions || type !== "rdk_function")
        .map((type) => ({ kind: "block", type })),
    })),
});

export const blockTheme = Blockly.Theme.defineTheme("rdk", {
  name: "rdk",
  base: Blockly.Themes.Classic,
  fontStyle: { family: "DM Sans, sans-serif", weight: "600", size: 12 },
  componentStyles: {
    workspaceBackgroundColour: "#f6f9ff",
    toolboxBackgroundColour: "#edf2fa",
    toolboxForegroundColour: "#182941",
    flyoutBackgroundColour: "#e4ecf8",
    flyoutForegroundColour: "#182941",
    flyoutOpacity: 1,
    scrollbarColour: "#98a9bf",
  },
});

function demoBlock(
  type: string,
  fields?: Record<string, string | number>,
  next?: Blockly.serialization.blocks.State,
): Blockly.serialization.blocks.State {
  return { type, fields, next: next && { block: next } };
}

const turn = demoBlock("rdk_turn", { DEG: 90, DIRECTION: "right" });
const move = demoBlock("rdk_move", { CM: 45, DIRECTION: "forward" }, turn);
const finish = demoBlock("rdk_light", { LIGHT: "#c7f45b" });
const repeat = {
  ...demoBlock("rdk_repeat", { TIMES: 4 }, finish),
  inputs: { DO: { block: move } },
};
const light = demoBlock("rdk_light", { LIGHT: "#26e2e9" }, repeat);
const start = { ...demoBlock("rdk_start", undefined, light), x: 36, y: 42 };

export const demoProgram = { blocks: { languageVersion: 0, blocks: [start] } };

export type Step =
  | {
      id: string;
      kind: "move" | "turn";
      value: number;
      rpm: number;
      stop?: StopMode;
    }
  | { id: string; kind: "wait"; value: number }
  | { id: string; kind: "light"; value: string }
  | { id: string; kind: "motor_angle"; motor: number; value: number }
  | { id: string; kind: "motor_position_off"; motor: number }
  | {
      id: string;
      kind: "motor_rpm" | "motor_pwm";
      motor: number;
      value: number;
      seconds: number;
      stop?: StopMode;
    }
  | {
      id: string;
      kind: "motor_add" | "motor_cm";
      motor: number;
      value: number;
      stop?: StopMode;
    };

export function planProgram(
  workspace: Blockly.Workspace,
  functionSpace?: Blockly.Workspace,
): Step[] {
  const starters = workspace
    .getTopBlocks(false)
    .filter((block) => block.type === "rdk_start" && block.isEnabled());
  if (starters.length !== 1)
    throw Error("Use exatamente um bloco “Ao iniciar” para executar.");
  const steps: Step[] = [];
  const nameOf = (block: Blockly.Block) =>
    String(block.getFieldValue("NAME")).trim();
  const functions = new Map<string, Blockly.Block>();
  for (const block of functionSpace?.getTopBlocks(false) ?? []) {
    if (block.type !== "rdk_function" || !block.isEnabled()) continue;
    const name = nameOf(block);
    if (!name) throw Error("Dê um nome a cada função.");
    if (functions.has(name))
      throw Error(`Mais de uma função usa o nome “${name}”.`);
    functions.set(name, block);
  }
  const calls = new Set<string>();
  let visited = 0;
  const collect = (first: Blockly.Block | null) => {
    for (let block = first; block; block = block.getNextBlock()) {
      if (++visited > 400)
        throw Error("A sequência ultrapassa o limite de 400 passos.");
      if (!block.isEnabled()) continue;
      const id = block.id;
      switch (block.type) {
        case "rdk_call": {
          const name = nameOf(block);
          const definition = functions.get(name);
          if (!definition) throw Error(`Função “${name}” não encontrada.`);
          if (calls.has(name))
            throw Error(`A função “${name}” chama a si mesma.`);
          calls.add(name);
          collect(definition.getInputTargetBlock("DO"));
          calls.delete(name);
          break;
        }
        case "rdk_motor_rpm":
        case "rdk_motor_pwm":
          steps.push({
            id,
            kind: block.type === "rdk_motor_rpm" ? "motor_rpm" : "motor_pwm",
            motor: Number(block.getFieldValue("MOTOR")),
            value:
              Number(block.getFieldValue("VALUE")) *
              (block.getFieldValue("SIGN") === "-1" ? -1 : 1),
            seconds: Number(block.getFieldValue("SECONDS")),
            stop: stopOf(block),
          });
          break;
        case "rdk_motor_position_off":
          steps.push({
            id,
            kind: "motor_position_off",
            motor: Number(block.getFieldValue("MOTOR")),
          });
          break;
        case "rdk_motor_angle":
        case "rdk_motor_add":
        case "rdk_motor_cm":
          steps.push({
            id,
            kind:
              block.type === "rdk_motor_angle"
                ? "motor_angle"
                : block.type === "rdk_motor_add"
                  ? "motor_add"
                  : "motor_cm",
            motor: Number(block.getFieldValue("MOTOR")),
            value: Number(block.getFieldValue("VALUE")),
            stop: stopOf(block),
          });
          break;
        case "rdk_move":
          steps.push({
            id,
            kind: "move",
            rpm: Number(block.getFieldValue("RPM") ?? driveRpm.default),
            stop: stopOf(block),
            value:
              Number(block.getFieldValue("CM")) *
              (block.getFieldValue("DIRECTION") === "reverse" ? -1 : 1),
          });
          break;
        case "rdk_turn":
          steps.push({
            id,
            kind: "turn",
            rpm: Number(block.getFieldValue("RPM") ?? driveRpm.default),
            stop: stopOf(block),
            value:
              Number(block.getFieldValue("DEG")) *
              (block.getFieldValue("DIRECTION") === "left" ? -1 : 1),
          });
          break;
        case "rdk_wait":
          steps.push({
            id,
            kind: "wait",
            value: Number(block.getFieldValue("SECONDS")),
          });
          break;
        case "rdk_light":
          steps.push({
            id,
            kind: "light",
            value: block.getFieldValue("LIGHT"),
          });
          break;
        case "rdk_repeat":
          for (let i = 0; i < Number(block.getFieldValue("TIMES")); i++)
            collect(block.getInputTargetBlock("DO"));
          break;
      }
    }
  };
  collect(starters[0].getNextBlock());
  if (!steps.length) throw Error("Encaixe um comando abaixo de “Ao iniciar”.");
  return steps;
}

export const initialPose = { x: 153, y: 139, heading: 0, light: "off" };
export type RobotPose = typeof initialPose;
