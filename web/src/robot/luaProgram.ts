import { wheelCm, wheelSide, type RobotProfile } from "./robotDevice";
import type { Step } from "./robotProgram";

export type LuaMarker = { blocks: string[]; light?: string };
export type LuaPlan =
  | { script: string; markers?: LuaMarker[] }
  | { slot: number };

const motorNames = {
  motor_rpm: "rpm",
  motor_pwm: "pwm",
  motor_add: "incremento",
  motor_cm: "cm",
};

export function generateLua(
  steps: Step[],
  profile: RobotProfile,
): LuaPlan & { script: string } {
  const wheels = [0, 0, 0, 0];
  profile.wheels.forEach((wheel, index) => {
    const side = wheelSide(wheel, index);
    if (side !== "auxiliary")
      wheels[wheel.motor - 1] =
        (wheel.diameterCm ?? wheelCm) * (side === "right" ? -1 : 1);
  });
  const lines = [`robo.configurar(${[profile.track, ...wheels].join(", ")})`];
  const markers: LuaMarker[] = [];
  const emit = (blocks: Step[], command: string, light?: string) => {
    markers.push({ blocks: blocks.map(({ id }) => id), light });
    lines.push(`robo.marcar(${markers.length}); ${command}`);
  };
  for (let index = 0; index < steps.length; ) {
    const step = steps[index++];
    if (step.kind === "motor_angle") {
      emit([step], `robo.definir_angulo(${step.motor}, ${step.value})`);
    } else if (step.kind === "motor_position_off") {
      emit([step], `robo.desabilitar_posicao(${step.motor})`);
    } else if ("motor" in step) {
      const uses = [0, 0, 0, 0];
      const waves: { lines: string[]; blocks: Step[] }[] = [];
      let motorStep = step;
      for (;;) {
        const axis = motorStep.motor;
        const wave = (waves[uses[axis - 1]++] ??= { lines: [], blocks: [] });
        const mode = motorNames[motorStep.kind];
        const args = [JSON.stringify(mode), motorStep.value];
        if ("seconds" in motorStep) args.push(motorStep.seconds);
        if (motorStep.stop && motorStep.stop !== "livre")
          args.push(JSON.stringify(motorStep.stop));
        wave.lines.push(`[${axis}]={${args.join(", ")}}`);
        wave.blocks.push(motorStep);
        const next = steps[index];
        if (
          !next ||
          !("motor" in next) ||
          next.kind === "motor_angle" ||
          next.kind === "motor_position_off"
        )
          break;
        motorStep = next;
        index++;
      }
      for (const wave of waves)
        emit(wave.blocks, `robo.lote{${wave.lines.join(", ")}}`);
    } else if (step.kind === "move" || step.kind === "turn") {
      if (
        !wheels.some((wheel) => wheel > 0) ||
        !wheels.some((wheel) => wheel < 0)
      )
        throw Error("Configure os motores de tração no modelador.");
      if (step.kind === "turn" && profile.track < 1)
        throw Error("Informe a distância entre rodas para girar o robô.");
      const method = step.kind === "move" ? "avancar" : "girar";
      const stop =
        step.stop && step.stop !== "livre"
          ? `, ${JSON.stringify(step.stop)}`
          : "";
      emit([step], `robo.${method}(${step.value}, ${step.rpm ?? 80}${stop})`);
    } else if (step.kind === "wait") {
      emit([step], `robo.esperar(${step.value})`);
    } else if (step.kind === "light") {
      const color =
        step.value === "off"
          ? [0, 0, 0]
          : step.value
              .slice(1)
              .match(/../g)
              ?.map((hex) => Number.parseInt(hex, 16));
      emit([step], `robo.luz(${color?.join(", ")})`, step.value);
    }
  }
  return { script: lines.join("\n") + "\n", markers };
}
