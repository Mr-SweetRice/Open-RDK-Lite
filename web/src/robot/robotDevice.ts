import type { RobotPose } from "./robotProgram";
import type { LuaPlan } from "./luaProgram";
import { wheelCm } from "../../shared/robotGeometry.json";
export { wheelCm };

export type Wheel = {
  motor: number;
  side?: "left" | "right" | "auxiliary";
  diameterCm?: number;
};
export const wheelSide = (wheel: Wheel, index: number) =>
  wheel.side ?? (index === 0 ? "left" : "right");
export type RobotProfile = {
  track: number;
  pwm: number;
  wheels: Wheel[];
};

export type MotorReading = {
  mode: number;
  degrees: number;
  rpm: number;
  power: number;
};

type Counts = [number, number, number, number];
export type RobotEvent =
  | { type: "counts"; counts: Counts; timestamp?: number }
  | {
      type: "motors";
      timestamp: number;
      motors: MotorReading[];
    }
  | { type: "config"; cpr: number }
  | { type: "block"; id: string }
  | { type: "light"; value: string }
  | { type: "done" }
  | { type: "error"; message: string };

export function advanceOdometry(
  pose: RobotPose,
  previous: Counts,
  current: Counts,
  profile: RobotProfile,
  cpr: number,
): RobotPose {
  const distances = { left: [] as number[], right: [] as number[] };
  profile.wheels.forEach((wheel, index) => {
    const side = wheelSide(wheel, index);
    if (side === "auxiliary") return;
    const i = wheel.motor - 1;
    distances[side].push(
      ((current[i] - previous[i]) * Math.PI * (wheel.diameterCm ?? wheelCm)) /
        cpr,
    );
  });
  if (!distances.left.length || !distances.right.length) return pose;
  const average = (values: number[]) =>
    values.reduce((sum, value) => sum + value, 0) / values.length;
  const left = average(distances.left),
    right = average(distances.right);
  if (left === 0 && right === 0) return pose;
  const distance = (left + right) / 2;
  const turn = profile.track > 0 ? (left - right) / profile.track : 0;
  const mid = (pose.heading * Math.PI) / 180 + turn / 2;
  const travel =
    Math.abs(turn) < 1e-9
      ? distance
      : (distance * Math.sin(turn / 2)) / (turn / 2);
  return {
    ...pose,
    x: pose.x + travel * Math.sin(mid),
    y: pose.y - travel * Math.cos(mid),
    heading: pose.heading + (turn * 180) / Math.PI,
  };
}

export async function runRobot(
  plan: LuaPlan,
  signal: AbortSignal,
  event: (value: RobotEvent) => void,
) {
  await readRobotEvents("run", plan, signal, event);
}

export const localRobotBridge = () =>
  window.location.protocol === "http:" &&
  ["127.0.0.1", "localhost"].includes(window.location.hostname);

export const watchRobot = (
  signal: AbortSignal,
  event: (value: RobotEvent) => void,
) => readRobotEvents("telemetry", {}, signal, event);

export async function robotJson<T>(
  path: "library" | "tuning",
  payload: object,
  signal?: AbortSignal,
): Promise<T> {
  if (!localRobotBridge())
    throw Error("Abra o Hub pelo servidor local para conectar ao robô.");
  const response = await fetch("/api/rdk/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  const value = await response.json().catch(() => null);
  if (!response.ok || !value || value.type === "error")
    throw Error(
      value?.message ?? "A conexão com o robô está ocupada ou indisponível.",
    );
  return value;
}

async function readRobotEvents(
  path: "run" | "telemetry",
  body: object,
  signal: AbortSignal,
  event: (value: RobotEvent) => void,
) {
  if (!localRobotBridge())
    throw Error("Abra o Hub pelo servidor local para conectar ao robô.");
  const response = await fetch("/api/rdk/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (response.status === 409) {
    const message = path === "run" ? await response.text() : "";
    throw Error(
      path === "run"
        ? message || "Já existe uma execução no robô."
        : "Aguardando a conexão com o robô ficar livre.",
    );
  }
  if (
    !response.ok ||
    !response.body ||
    !response.headers.get("content-type")?.includes("ndjson")
  ) {
    throw Error("A ponte local do robô não está disponível.");
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      pending += chunk.value;
      let newline;
      while ((newline = pending.indexOf("\n")) >= 0) {
        const message: RobotEvent = JSON.parse(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        if (message.type === "error") throw Error(message.message);
        if (message.type === "done") return;
        event(message);
      }
    }
    throw Error(
      path === "run"
        ? "A execução foi encerrada sem confirmação do robô."
        : "A conexão de telemetria foi encerrada.",
    );
  } finally {
    await reader.cancel().catch(() => {});
  }
}
