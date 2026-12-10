import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { discovery, Robot } from "../server/robot-bridge.mjs";

const args = process.argv.slice(2);
if (!args.includes("--move")) {
  console.log(
    "Uso: node scripts/robot-hardware-check.mjs --move [--example] [--out arquivo.json]",
  );
  process.exit(0);
}
const origin = "http://127.0.0.1:5195";
const motors = [1, 2, 3, 4];
const host = await discovery(AbortSignal.timeout(3500));
const key = (
  await readFile(new URL("../.rdk-device-key", import.meta.url), "utf8")
).trim();
const profile = { track: 0, pwm: 40, wheels: [{ motor: 1 }, { motor: 2 }] };
const circumference = Math.PI * 3.2;
const report = [];

const batch = (kind, value, seconds) =>
  motors.map((motor) => ({
    id: `${kind}-${motor}`,
    kind,
    motor,
    value: typeof value === "function" ? value(motor) : value,
    ...(seconds === undefined ? {} : { seconds }),
  }));

async function getBoardState() {
  const robot = new Robot(host);
  try {
    if ((await robot.request("NET AUTH " + key, 800)) !== "OK")
      throw Error("Falha de autenticação");
    const fields = (await robot.request("DEMO BATCH POLL")).split(",");
    if (fields[0] !== "A2" || fields.length !== 18)
      throw Error("Firmware sem telemetria conjunta");
    return motors.map((_, i) => ({
      degrees: Number(fields[3 + 4 * i]),
      power: Number(fields[5 + 4 * i]),
    }));
  } finally {
    robot.close();
    await delay(100);
  }
}

async function run(name, steps, expectedTravel, verify) {
  console.log(`Executando ${name}…`);
  const data = { name, samples: [], starts: [], error: null };
  report.push(data);
  try {
    const before = await getBoardState();
    if (before.some(({ power }) => power !== 0))
      throw Error("Saída ativa antes do ensaio");
    const reply = await fetch(origin + "/api/rdk/run", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ host, profile, steps }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!reply.ok || !reply.body)
      throw Error(`Hub respondeu HTTP ${reply.status}`);
    let buffer = "";
    let done = false;
    for await (const chunk of reply.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf("\n")) !== -1) {
        const event = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (event.type === "motors") data.samples.push(event);
        if (event.type === "block")
          data.starts.push({
            id: event.id,
            time: performance.now(),
            sample: data.samples.length - 1,
          });
        if (event.type === "error") throw Error(event.message);
        if (event.type === "done") done = true;
      }
    }
    if (!done || !data.samples.length)
      throw Error("Execução ou telemetria sem confirmação");
    await delay(150);
    const after = await getBoardState();
    if (after.some(({ power }) => power !== 0))
      throw Error("Saída ativa após o ensaio");
    const delta = after.map(({ degrees }, i) => degrees - before[i].degrees);
    data.deltaDeg = delta.map((v) => Number(v.toFixed(1)));
    data.finalDeg = after.map(({ degrees }) => Number(degrees.toFixed(1)));
    data.peakRpm = motors.map((_, i) =>
      Number(
        Math.max(
          ...data.samples.map(({ motors }) => Math.abs(motors[i].rpm)),
        ).toFixed(1),
      ),
    );
    if (expectedTravel !== undefined) {
      data.progressGapDeg = Number(
        Math.max(
          ...data.samples.map(({ motors }) => {
            const travel = motors.map(
              ({ degrees }, i) => degrees - before[i].degrees,
            );
            return Math.max(...travel) - Math.min(...travel);
          }),
        ).toFixed(1),
      );
      data.arrivalMs = motors.map((_, i) => {
        const sample = data.samples.find(
          ({ motors }) =>
            Math.abs(motors[i].degrees - before[i].degrees - expectedTravel) <=
            5,
        );
        return sample ? sample.timestamp - data.samples[0].timestamp : null;
      });
      if (delta.some((value) => Math.abs(value - expectedTravel) > 5))
        throw Error("Um ou mais motores ficaram a mais de 5° do alvo");
    }
    verify?.({ before, after, delta, data });
    return { before, after, delta, data };
  } catch (error) {
    data.error = error.message;
    return { data };
  } finally {
    console.log(
      data.error ? `Falhou — ${data.error}` : (data.note ?? "Concluído"),
    );
    await delay(120);
  }
}

const baseline = (await getBoardState()).map((motor) => motor.degrees);
const cases = [
  ["PWM +20%", batch("motor_pwm", 20, 0.5), 1],
  ["PWM −20%", batch("motor_pwm", -20, 0.5), -1],
  ["PWM +40%", batch("motor_pwm", 40, 0.5), 1],
  ["PWM −40%", batch("motor_pwm", -40, 0.5), -1],
  ["RPM +80", batch("motor_rpm", 80, 3), 1],
  ["RPM −80", batch("motor_rpm", -80, 3), -1],
];
for (const [name, steps, direction] of cases) {
  await run(name, steps, undefined, ({ delta, data }) => {
    const mode = steps[0].kind === "motor_rpm" ? 1 : 3;
    const stalled = motors.filter((_, i) => delta[i] * direction < 4);
    if (stalled.length) {
      const message = `Sem avanço no sentido solicitado: ${stalled.map((motor) => `M${motor}`).join(", ")}`;
      if (mode !== 3 || Math.abs(steps[0].value) !== 20) throw Error(message);
      data.note = message;
    }
    const active = data.samples.filter(({ motors }) =>
      motors.every((motor) => motor.mode === mode),
    );
    if (!active.length) throw Error("Partida conjunta não registrada");
    if (mode === 1) {
      const end = active.at(-1);
      const begin = active.find(
        ({ timestamp }) => timestamp >= end.timestamp - 1100,
      );
      const elapsed = end.timestamp - begin.timestamp;
      if (elapsed < 800)
        throw Error("Telemetria insuficiente para medir a velocidade");
      data.steadyRpm = motors.map((_, i) =>
        Number(
          (
            ((end.motors[i].degrees - begin.motors[i].degrees) * 60_000) /
            (360 * elapsed)
          ).toFixed(1),
        ),
      );
      if (data.steadyRpm.some((rpm) => Math.abs(rpm - steps[0].value) > 20))
        throw Error(
          "Um ou mais motores se afastaram mais de 20 RPM da referência",
        );
    } else {
      data.appliedPwm = active[0].motors.map(({ power }) => power);
      if (
        active.some(({ motors }) =>
          motors.some(({ power }) => power * direction <= 0),
        )
      )
        throw Error("O PWM aplicado não correspondeu ao sentido solicitado");
    }
  });
}

const prePosition = (await getBoardState()).map((motor) => motor.degrees);
const targets = prePosition.map((v) => v + 720);
await run(
  "Ângulo absoluto +720°",
  batch("motor_angle", (m) => targets[m - 1]),
  720,
);
await run("Adicionar ângulo −360°", batch("motor_add", -360), -360);
await run("Girar 3 cm", batch("motor_cm", 3), (3 * 360) / circumference);
const individualTravel = [90, 70, -90, -70];
await run(
  "Quatro alvos diferentes",
  batch("motor_add", (motor) => individualTravel[motor - 1]),
  undefined,
  ({ delta, data }) => {
    if (
      !data.samples.some(({ motors }) => motors.every(({ mode }) => mode === 2))
    )
      throw Error("Partida conjunta não registrada");
    if (delta.some((value, i) => Math.abs(value - individualTravel[i]) > 5))
      throw Error("Um ou mais motores ficaram a mais de 5° de seu alvo");
  },
);
await run(
  "Retorno à posição inicial",
  batch("motor_angle", (m) => baseline[m - 1]),
  undefined,
  ({ after }) => {
    if (after.some(({ degrees }, i) => Math.abs(degrees - baseline[i]) > 5))
      throw Error("Um ou mais motores não retornaram à posição inicial");
  },
);

if (args.includes("--example")) {
  const example = Array.from({ length: 4 }, (_, i) => [
    ...batch("motor_angle", 3600).map((step) => ({
      ...step,
      id: `ida-${i}-${step.motor}`,
    })),
    { id: `espera-ida-${i}`, kind: "wait", value: 2 },
    ...batch("motor_angle", 0).map((step) => ({
      ...step,
      id: `volta-${i}-${step.motor}`,
    })),
    { id: `espera-volta-${i}`, kind: "wait", value: 2 },
  ]).flat();
  await run(
    "Exemplo de 4 ciclos de 3600° e retorno",
    example,
    undefined,
    ({ after, data }) => {
      if (after.some(({ degrees }) => Math.abs(degrees) > 5))
        throw Error("Um ou mais motores não retornaram a 0°");
      data.phaseGapDeg = [];
      const starts = data.starts.filter(({ id }) =>
        /^(ida|volta)-\d-1$/.test(id),
      );
      if (starts.length !== 8) throw Error("Uma ou mais fases não iniciaram");
      for (const [index, start] of starts.entries()) {
        const target = index % 2 === 0 ? 3600 : 0;
        const next = starts[index + 1];
        const interval = data.samples.slice(
          start.sample,
          next ? next.sample + 1 : undefined,
        );
        if (
          !interval.some(({ motors }) =>
            motors.every(({ degrees }) => Math.abs(degrees - target) <= 2),
          )
        )
          throw Error(
            `Alvo de ${target}° não confirmado no ciclo ${Math.floor(index / 2) + 1}`,
          );
        const initial = interval[0].motors.map(({ degrees }) => degrees);
        data.phaseGapDeg.push(
          Number(
            Math.max(
              ...interval.map(({ motors }) => {
                const travel = motors.map(
                  ({ degrees }, motor) => degrees - initial[motor],
                );
                return Math.max(...travel) - Math.min(...travel);
              }),
            ).toFixed(1),
          ),
        );
      }
    },
  );
}

const summary = report.map(({ samples, starts, ...metrics }) => ({
  ...metrics,
  frames: samples.length,
}));
console.log(JSON.stringify({ host, summary }, null, 2));
const outfile = args.indexOf("--out");
if (outfile !== -1)
  await writeFile(args[outfile + 1], JSON.stringify({ host, report }, null, 2));
if (summary.some((entry) => entry.error)) process.exitCode = 1;
