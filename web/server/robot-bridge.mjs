import { randomInt } from "node:crypto";
import { createSocket } from "node:dgram";
import { readFile, writeFile } from "node:fs/promises";
import { createConnection, isIPv4 } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { performance } from "node:perf_hooks";
import geometry from "../shared/robotGeometry.json" with { type: "json" };
import {
  library,
  luaSource,
  readSlot,
  upload,
  validSlot,
} from "./lua-bridge.mjs";

const TCP = 42192;
const UDP = 42193;
const sync = Buffer.from([0xaa, 0x55, 0xaa, 0x55]);

export async function discovery(signal) {
  const socket = createSocket("udp4");
  const found = new Set();
  let error;
  socket.on("error", (err) => {
    error = err;
  });
  socket.on("message", (bytes, peer) => {
    if (peer.port === UDP && bytes.toString() === "RDK-LITE TUNER 1")
      found.add(peer.address);
  });
  try {
    await new Promise((resolve, reject) => {
      socket.once("error", reject);
      socket.bind(0, () => {
        socket.removeListener("error", reject);
        resolve();
      });
    });
    socket.setBroadcast(true);
    for (let i = 0; i < (found.size ? 3 : 6); i++) {
      signal.throwIfAborted();
      socket.send("RDK-LITE DISCOVER 1", UDP, "255.255.255.255");
      await delay(300, undefined, { signal });
      if (error) throw error;
    }
    if (found.size !== 1)
      throw Error(
        found.size
          ? "Mais de um robô respondeu. Informe o IPv4."
          : "Robô não encontrado no Wi-Fi. Confira a rede ou informe o IPv4.",
      );
    return [...found][0];
  } finally {
    socket.close();
  }
}

export class Robot {
  #socket;
  #pending;
  #buffer = Buffer.alloc(0);
  #sequence = 0;
  #error;
  #connected = false;

  constructor(host) {
    this.#socket = createConnection({ host, port: TCP });
    this.#socket.setNoDelay(true);
    this.#socket.on("connect", () => {
      this.#connected = true;
    });
    this.#socket.on("error", (error) => this.#fail(error));
    this.#socket.on("close", () =>
      this.#fail(Error("Conexão com o ESP32 encerrada.")),
    );
    this.#socket.on("data", (bytes) => this.#read(bytes));
  }

  #fail(error) {
    this.#error ??= error;
    this.#pending?.finish(this.#error);
  }

  #read(bytes) {
    this.#buffer = Buffer.concat([this.#buffer, bytes]);
    while (this.#buffer.length >= 5) {
      const index = this.#buffer.indexOf(sync);
      if (index < 0) {
        this.#buffer = this.#buffer.subarray(-3);
        return;
      }
      this.#buffer = this.#buffer.subarray(index);
      if (this.#buffer.length < 5) return;
      const size = this.#buffer[4];
      if (size === 0 || size > 200) {
        this.#buffer = this.#buffer.subarray(1);
        continue;
      }
      if (this.#buffer.length < size + 9) return;
      const frame = this.#buffer.subarray(0, size + 9);
      this.#buffer = this.#buffer.subarray(size + 9);
      if (
        frame[size + 5] === 1 &&
        frame.readUIntBE(size + 6, 3) === this.#pending?.seq
      ) {
        this.#pending.finish(null, frame.toString("utf8", 5, 5 + size));
      }
    }
  }

  request(command, ms = 280) {
    if (this.#error || this.#pending)
      return Promise.reject(this.#error ?? Error("Comando em andamento."));
    const bytes = Buffer.from(command, "ascii");
    if (!bytes.length || bytes.length > 200)
      return Promise.reject(Error("Comando inválido."));
    const seq = ++this.#sequence & 0xffffff;
    const tail = Buffer.from([1, seq >> 16, seq >> 8, seq]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#fail(
          Object.assign(
            Error(
              this.#connected
                ? "O ESP32 deixou de responder pelo Wi-Fi."
                : "O ESP32 foi localizado, mas a rede não abriu a conexão de controle TCP.",
            ),
            { code: "ETIMEDOUT" },
          ),
        );
        this.close();
      }, ms);
      this.#pending = {
        seq,
        finish: (error, reply) => {
          clearTimeout(timer);
          this.#pending = undefined;
          if (error) reject(error);
          else if (reply.startsWith("ERR")) reject(Error(reply));
          else resolve(reply);
        },
      };
      this.#socket.write(
        Buffer.concat([sync, Buffer.from([bytes.length]), bytes, tail]),
      );
    });
  }

  close() {
    this.#socket.destroy();
  }
}

const within = (value, min, max) =>
  Number.isFinite(value) && value >= min && value <= max;
const positiveInteger = (value, min, max) =>
  Number.isInteger(value) && within(value, min, max);
const wheelSide = (wheel, index) =>
  wheel.side ?? (index === 0 ? "left" : "right");
const wheelCircumference = (profile, motor) =>
  Math.PI *
  (profile.wheels.find((wheel) => wheel.motor === motor)?.diameterCm ??
    geometry.wheelCm);

const validDriveRpm = (rpm) =>
  rpm === undefined ||
  positiveInteger(rpm, geometry.driveRpm.min, geometry.driveRpm.max);
const isDriveStep = (step) => step.kind === "move" || step.kind === "turn";
function validStep(step) {
  if (!step || typeof step.id !== "string" || step.id.length > 128)
    return false;
  switch (step.kind) {
    case "move":
      return within(step.value, -150, 150) && validDriveRpm(step.rpm);
    case "turn":
      return within(step.value, -360, 360) && validDriveRpm(step.rpm);
    case "wait":
      return within(step.value, 0, 5);
    case "light":
      return (
        typeof step.value === "string" &&
        /^(off|#[0-9a-f]{6})$/i.test(step.value)
      );
    default:
      if (!positiveInteger(step.motor, 1, 4)) return false;
      switch (step.kind) {
        case "motor_rpm":
          return (
            within(Math.abs(step.value), 50, 750) &&
            typeof step.value === "number" &&
            within(step.seconds, 0.1, 10)
          );
        case "motor_pwm":
          return (
            positiveInteger(step.value, -100, 100) &&
            within(step.seconds, 0.1, 10)
          );
        case "motor_angle":
        case "motor_add":
          return within(step.value, -36000, 36000);
        case "motor_cm":
          return within(step.value, -150, 150);
        default:
          return false;
      }
  }
}

function validate({ steps, profile, host }) {
  if (typeof host !== "string" || (host && !isIPv4(host)))
    throw Error("Informe um IPv4 válido.");
  if (
    !profile ||
    !within(profile.track, 0, 200) ||
    !positiveInteger(profile.pwm, 5, 70) ||
    !Array.isArray(profile.wheels) ||
    profile.wheels.length > 4 ||
    profile.wheels.some(
      (w) =>
        !positiveInteger(w?.motor, 1, 4) ||
        (w.side !== undefined &&
          !["left", "right", "auxiliary"].includes(w.side)) ||
        (w.diameterCm !== undefined && !within(w.diameterCm, 0.5, 20)),
    ) ||
    (profile.wheels.some(({ side }) => side === undefined) &&
      (profile.wheels.length !== 2 ||
        profile.wheels.some(({ side }) => side !== undefined))) ||
    new Set(profile.wheels.map(({ motor }) => motor)).size !==
      profile.wheels.length
  ) {
    throw Error("Confira os canais, a distância entre rodas e o PWM do robô.");
  }
  if (
    !Array.isArray(steps) ||
    !positiveInteger(steps.length, 1, 400) ||
    !steps.every(validStep)
  ) {
    throw Error("O programa contém um bloco inválido.");
  }
  if (steps.some(isDriveStep)) {
    const sides = profile.wheels.map(wheelSide);
    if (!sides.includes("left") || !sides.includes("right"))
      throw Error("Configure os motores de tração no modelador.");
  }
  if (steps.some((step) => step.kind === "turn") && profile.track < 1)
    throw Error("Informe a distância entre rodas para girar o robô.");
}

function programActions({ steps, profile }) {
  const emptyAxes = () => Array.from({ length: 4 }, () => [-1, 0, 0]);
  const actions = [];
  for (let index = 0; index < steps.length; ) {
    const step = steps[index++];
    if ("motor" in step) {
      const waves = [];
      const sequence = [0, 0, 0, 0];
      let next = step;
      for (;;) {
        const axis = next.motor - 1;
        const group = sequence[axis]++;
        const action = (waves[group] ??= {
          op: 1,
          option: 0,
          axes: emptyAxes(),
          steps: [],
        });
        const mode =
          next.kind === "motor_rpm"
            ? 1
            : next.kind === "motor_pwm"
              ? 3
              : next.kind === "motor_angle"
                ? 2
                : 4;
        const target =
          next.kind === "motor_cm"
            ? (next.value * 360) / wheelCircumference(profile, next.motor)
            : next.value;
        action.axes[axis] = [mode, target, next.seconds ?? 0];
        action.steps.push(next);
        if (index === steps.length || !("motor" in steps[index])) break;
        next = steps[index++];
      }
      actions.push(...waves);
      continue;
    }
    const axes = emptyAxes();
    if (isDriveStep(step)) {
      const distance =
        step.kind === "move"
          ? step.value
          : (step.value * Math.PI * profile.track) / 360;
      const wheels = profile.wheels
        .map((wheel, i) => ({
          side: wheelSide(wheel, i),
          motor: wheel.motor,
          circumference: wheelCircumference(profile, wheel.motor),
        }))
        .filter((wheel) => wheel.side !== "auxiliary");
      const smallest = Math.min(
        ...wheels.map(({ circumference }) => circumference),
      );
      const rpm = step.rpm ?? geometry.driveRpm.default;
      for (const { side, motor, circumference } of wheels) {
        const angle = (distance * 360) / circumference;
        axes[motor - 1] = [
          2,
          step.kind === "turn" && side === "right" ? -angle : angle,
          (rpm * smallest) / circumference,
        ];
      }
      actions.push({ op: 5, option: 0, axes, steps: [step] });
    } else if (step.kind === "wait") {
      axes[0][1] = step.value;
      actions.push({ op: 3, option: 0, axes, steps: [step] });
    } else {
      actions.push({
        op: 4,
        option:
          step.value === "off" ? 0 : Number.parseInt(step.value.slice(1), 16),
        axes,
        steps: [step],
      });
    }
  }
  return actions;
}

const readingFormat = new Intl.NumberFormat("pt-BR", {
  maximumFractionDigits: 2,
});
const angle = (value) => `${readingFormat.format(value)}°`;

function firmwareFailure(reply) {
  const [prefix, reason, channel, target, degrees, rpm, power, ...extra] =
    reply.split(",");
  if (prefix !== "WHY" || extra.length || power === undefined) return null;
  if (
    reason === "POSITION_TIMEOUT" ||
    reason === "RPM_TIMEOUT" ||
    reason === "TARGET_RANGE"
  ) {
    if (
      !positiveInteger(Number(channel), 1, 4) ||
      ![target, degrees, rpm, power].every(
        (v) => v && Number.isFinite(Number(v)),
      )
    )
      return null;
    if (reason === "TARGET_RANGE")
      return `M${channel}: o alvo absoluto de ${angle(Number(target))} está fora do limite do ESP32. Posição atual: ${angle(Number(degrees))}.`;
    return `M${channel} não estabilizou em ${angle(Number(target))} ${reason === "RPM_TIMEOUT" ? "no tempo do movimento" : "dentro de 20 s"}. Posição: ${angle(Number(degrees))} · erro: ${angle(Number(target) - Number(degrees))} · velocidade: ${readingFormat.format(Number(rpm))} RPM · PWM: ${power}%.`;
  }
  return (
    {
      MOTION_INTERRUPTED:
        "O ESP32 encerrou o controle antes de concluir o programa.",
      ENCODER_CONFIG:
        "O ESP32 está sem contagens por volta configuradas para os encoders.",
      BUSY: "Outro controle estava ativo no ESP32 quando o lote começou.",
      BATCH: "O ESP32 rejeitou um lote de comandos do programa.",
      LIGHT: "O ESP32 não conseguiu aplicar o comando de luz.",
    }[reason] ?? null
  );
}

async function encoderResolution(robot, allowUncalibrated = false) {
  const settings = (await robot.request("TUNE GETCFG4")).split(",");
  const cpr = Number(settings[1]);
  if (
    settings[0] !== "CFG4" ||
    settings.length !== 17 ||
    !positiveInteger(cpr, allowUncalibrated ? 0 : 1, 1_000_000)
  )
    throw Error("Aplique a calibração do encoder no painel do ESP32.");
  return cpr;
}

function motorSnapshot([tick, ...fields]) {
  const timestamp = Number(tick);
  if (
    fields.length !== 16 ||
    !positiveInteger(timestamp, 0, Number.MAX_SAFE_INTEGER)
  )
    throw Error("Telemetria dos motores inválida.");
  const motors = Array.from({ length: 4 }, (_, i) => {
    const [mode, degrees, rpm, power] = fields
      .slice(4 * i, 4 * i + 4)
      .map(Number);
    if (
      !(positiveInteger(mode, 0, 4) || mode === 6) ||
      !Number.isFinite(degrees) ||
      !Number.isFinite(rpm) ||
      !positiveInteger(power, -100, 100)
    )
      throw Error("Telemetria dos motores inválida.");
    return { mode, degrees, rpm, power };
  });
  return { timestamp, motors };
}

async function idleSnapshot(robot) {
  const [header, ...fields] = (await robot.request("DEMO BATCH POLL")).split(
    ",",
  );
  if (header !== "A2") throw Error("Telemetria dos encoders indisponível.");
  return motorSnapshot(fields);
}

function emitSnapshot(emit, cpr, { timestamp, motors }) {
  emit({ type: "motors", timestamp, motors });
  emit({
    type: "counts",
    timestamp,
    counts: motors.map(({ degrees }) => Math.round((degrees * cpr) / 360)),
  });
}

export async function execute(plan, robot, signal, emit, id) {
  const cpr = await encoderResolution(robot);
  if ((await robot.request("PROG INFO")) !== "PROG,1")
    throw Error("Atualize o firmware para executar o programa no ESP32.");
  if (plan.steps.some(isDriveStep)) {
    const capabilities = await robot
      .request("PROG DRIVE RPM")
      .catch(() => null);
    if (capabilities !== "DRIVE_RPM,1")
      throw Error(
        "Atualize o firmware do ESP32 para executar os blocos de movimento em RPM.",
      );
  }
  const actions = programActions(plan);
  async function expectOk(command) {
    signal.throwIfAborted();
    if ((await robot.request(command)) !== "OK")
      throw Error("O ESP32 não confirmou o programa.");
  }
  emit({ type: "config", cpr });
  await expectOk(`PROG BEGIN ${id} ${actions.length}`);
  for (const [index, { op, option, axes }] of actions.entries()) {
    const fields = axes.flat().map((value) => Number(value.toFixed(5)));
    await expectOk(
      `PROG PUT ${id} ${index} ${op} ${option} ${fields.join(" ")}`,
    );
  }
  signal.throwIfAborted();
  emitSnapshot(emit, cpr, await idleSnapshot(robot));
  await expectOk(`PROG START ${id}`);
  let cursor = 0;
  const lastPositionSample = new Map();
  for (;;) {
    signal.throwIfAborted();
    const fields = (await robot.request(`PROG POLL ${id}`)).split(",");
    const state = fields[1],
      next = Number(fields[2]);
    if (
      fields[0] !== "PR" ||
      fields.length !== 20 ||
      !positiveInteger(next, cursor, actions.length)
    )
      throw Error("Telemetria do programa inválida.");
    const snapshot = motorSnapshot(fields.slice(3));
    const { motors, timestamp } = snapshot;
    motors.forEach((motor, index) => {
      if (motor.mode === 2)
        lastPositionSample.set(index, { ...motor, timestamp });
    });
    emitSnapshot(emit, cpr, snapshot);
    while (cursor < next) {
      for (const step of actions[cursor++].steps) {
        emit({ type: "block", id: step.id });
        if (step.kind === "light") emit({ type: "light", value: step.value });
      }
    }
    if (state === "DONE") return;
    if (state === "FAIL") {
      const detail = await robot
        .request(`PROG WHY ${id}`)
        .then(firmwareFailure, () => null);
      if (detail) throw Error(detail);
      const recent = [...lastPositionSample]
        .filter(([, sample]) => timestamp - sample.timestamp <= 500)
        .sort(([a], [b]) => a - b)
        .map(
          ([index, sample]) =>
            `M${index + 1}: ${angle(sample.degrees)}, ${readingFormat.format(sample.rpm)} RPM, PWM ${sample.power}%`,
        );
      throw Error(
        recent.length
          ? `O ESP32 interrompeu o programa. Últimas leituras em controle de ângulo: ${recent.join(" · ")}.`
          : "O ESP32 interrompeu o programa sem identificar o motor ou a causa.",
      );
    }
    if (state !== "RUN") throw Error("Programa interrompido no ESP32.");
    await delay(55, undefined, { signal });
  }
}

async function executeLua(plan, robot, signal, emit, id) {
  const request = (command) => robot.request(command);
  const cpr = await encoderResolution(robot, true);
  emit({ type: "config", cpr });
  if (plan.slot === undefined)
    await upload(request, id, luaSource(plan.script));
  else await readSlot(request, id, plan.slot);
  emitSnapshot(emit, cpr, await idleSnapshot(robot));
  await request(`LUA RUN ${id}`);
  let cursor = 0;
  for (;;) {
    const [header, state, mark, ...sample] = (
      await request(`LUA POLL ${id}`)
    ).split(",");
    if (header !== "LR") throw Error("Telemetria Lua inválida.");
    emitSnapshot(emit, cpr, motorSnapshot(sample));
    const total = Number(mark);
    if (!positiveInteger(total, cursor, 400))
      throw Error("Progresso Lua inválido.");
    while (plan.markers && cursor < total) {
      const [prefix, after, ...indices] = (
        await request(`LUA TRACE ${id} ${cursor}`)
      ).split(",");
      if (
        prefix !== "MARKS" ||
        Number(after) !== cursor ||
        !indices.length ||
        cursor + indices.length > 400
      )
        throw Error("Histórico dos blocos inválido.");
      for (const entry of indices) {
        const marker = plan.markers[Number(entry) - 1];
        for (const block of marker?.blocks ?? [])
          emit({ type: "block", id: block });
        if (marker?.light !== undefined)
          emit({ type: "light", value: marker.light });
      }
      cursor += indices.length;
    }
    if (state === "DONE") return;
    if (state === "FAIL")
      throw Error((await request(`LUA FAIL ${id}`)).replace(/^FAIL,/, ""));
    if (state !== "RUN") throw Error("Execução Lua interrompida.");
    await delay(55, undefined, { signal });
  }
}

const keyPath = new URL("../.rdk-device-key", import.meta.url);
const validKey = /^[!-~]{16,64}$/;
async function robotKey() {
  const key = (await readFile(keyPath, "utf8")).trim();
  if (!validKey.test(key)) throw Error("Chave local da placa inválida.");
  return key;
}

const streamHeaders = {
  "Content-Type": "application/x-ndjson",
  "Cache-Control": "no-store",
};
const errorEvent = (error) => ({
  type: "error",
  message:
    error.code === "ENOENT"
      ? "Chave .rdk-device-key indisponível no Hub."
      : error.message,
});
const encodeEvent = (event) => JSON.stringify(event) + "\n";

export async function track(robot, signal, emit) {
  const cpr = await encoderResolution(robot, true);
  emit({ type: "config", cpr });
  for (;;) {
    signal.throwIfAborted();
    emitSnapshot(emit, cpr, await idleSnapshot(robot));
    await delay(100, undefined, { signal });
  }
}

async function streamTracking(res, signal) {
  let robot;
  const close = () => robot?.close();
  signal.addEventListener("abort", close, { once: true });
  try {
    res.writeHead(200, streamHeaders);
    const key = await robotKey();
    signal.throwIfAborted();
    const host = await discovery(signal);
    signal.throwIfAborted();
    robot = new Robot(host);
    if ((await robot.request("NET AUTH " + key, 2500)) !== "OK")
      throw Error("Falha de autenticação.");
    await track(robot, signal, (event) => {
      if (!signal.aborted) res.write(encodeEvent(event));
    });
  } catch (error) {
    if (!signal.aborted) res.write(encodeEvent(errorEvent(error)));
  } finally {
    signal.removeEventListener("abort", close);
    close();
    res.end();
  }
}

export function robotBridge() {
  let active = false;
  let cancelActive;
  let tracker;
  let tuner;
  let usb;
  let openingTuner = false;
  async function releaseTracker() {
    if (!tracker) return;
    const { controller, finished } = tracker;
    controller.abort();
    await finished;
  }
  function closeTuner(session) {
    if (session !== tuner) return;
    clearTimeout(session.timer);
    session.robot.close();
    tuner = undefined;
  }
  const tuneCommand =
    /^(?:GET (?:ENCODERS|IMU RAW)|SYS (?:PERF|CONTROL|RATE(?: (?:100|125|250|500))?|TASK (?:motors|motor[1-4]|encoders|rdk_link|execution|lua_vm|mpu6050|IDLE[01]))|TUNE (?:GETCFG4|SAVE|STOP|M1(?: GENERAL| [0-9.e+ -]+)?|MODEL [1-4](?: [0-9.e+ -]+)?|ZERO [1-4]|POLL [1-4]|CFG4 [0-9.e+ -]+|RUN [1-4] [12] -?[0-9.]+)|DEMO BATCH (?:POLL|[0-9.e+ -]+))$/;
  async function tune(req, res) {
    let owner;
    try {
      let json = "";
      for await (const chunk of req) {
        json += chunk;
        if (json.length > 1024)
          throw Error("Requisição de bancada muito grande.");
      }
      const { action, token, command, key: pairingKey } = JSON.parse(json);
      if (action === "pair") {
        if (typeof pairingKey !== "string" || !validKey.test(pairingKey))
          throw Error("A chave recebida por USB é inválida.");
        if (active || tuner || openingTuner || tracker)
          throw Error("Feche as outras abas de controle antes de vincular.");
        await writeFile(keyPath, pairingKey + "\n", { mode: 0o600 });
        res.end("{}");
      } else if (action === "open") {
        if (active || tuner || openingTuner || usb)
          throw Error("A conexão com o robô está ocupada.");
        openingTuner = true;
        owner = new AbortController();
        res.on("close", () => owner.abort());
        await releaseTracker();
        const key = await robotKey();
        const host = await discovery(owner.signal);
        owner.signal.throwIfAborted();
        const robot = new Robot(host);
        try {
          await robot.request("NET AUTH " + key, 2500);
          owner.signal.throwIfAborted();
          tuner = {
            robot,
            token: randomInt(1, 0x1000000),
            queue: Promise.resolve(),
          };
          const session = tuner;
          session.timer = setTimeout(() => closeTuner(session), 900);
        } catch (error) {
          robot.close();
          throw error;
        }
        res.end(JSON.stringify({ token: tuner.token }));
      } else {
        const session = tuner;
        if (!session || session.token !== token)
          throw Error("A sessão de ajuste foi encerrada.");
        if (action === "close") {
          closeTuner(session);
          res.end("{}");
        } else {
          if (
            action !== "request" ||
            typeof command !== "string" ||
            !tuneCommand.test(command)
          )
            throw Error("Comando de bancada inválido.");
          clearTimeout(session.timer);
          session.timer = setTimeout(() => closeTuner(session), 900);
          const reply = session.queue.then(() =>
            session.robot.request(command, 400),
          );
          session.queue = reply.catch(() => {});
          res.end(JSON.stringify({ reply: await reply }));
        }
      }
    } catch (error) {
      if (!res.destroyed) {
        res.statusCode = 400;
        res.end(JSON.stringify(errorEvent(error)));
      }
    } finally {
      if (owner) openingTuner = false;
    }
  }
  const middleware = async (req, res, next) => {
    if (
      ![
        "/api/rdk/run",
        "/api/rdk/stop",
        "/api/rdk/telemetry",
        "/api/rdk/library",
        "/api/rdk/tuning",
        "/api/rdk/usb",
      ].includes(req.url)
    )
      return next();
    // Keep the actuator bridge local and reject cross-origin requests from other sites.
    if (
      req.method !== "POST" ||
      !req.headers["content-type"]?.startsWith("application/json") ||
      !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
        req.socket.remoteAddress,
      ) ||
      req.headers.origin !== "http://" + req.headers.host ||
      !/^(localhost|127\.0\.0\.1):\d+$/.test(req.headers.host ?? "")
    ) {
      res.writeHead(403).end();
      return;
    }
    if (req.url === "/api/rdk/stop") {
      if (!cancelActive) {
        res.writeHead(409).end();
        return;
      }
      cancelActive();
      res.writeHead(202).end();
      return;
    }
    if (req.url === "/api/rdk/tuning") {
      res.setHeader("Content-Type", "application/json");
      await tune(req, res);
      return;
    }
    if (req.url === "/api/rdk/usb") {
      req.resume();
      if (active || tuner || openingTuner || usb) {
        res.writeHead(409).end("A conexão com o robô está ocupada.");
        return;
      }
      const releasingWifi = Boolean(tracker);
      usb = res;
      res.once("close", () => {
        if (usb === res) usb = undefined;
      });
      await releaseTracker();
      // Give the firmware's link task time to observe the closed TCP session.
      if (releasingWifi) await delay(100);
      if (!res.destroyed)
        res.writeHead(200, streamHeaders).write(encodeEvent({ type: "ready" }));
      return;
    }
    if (req.url === "/api/rdk/telemetry") {
      req.resume();
      if (active || tracker || tuner || openingTuner || usb) {
        res.writeHead(409).end();
        return;
      }
      const controller = new AbortController();
      res.on("close", () => controller.abort());
      const finished = streamTracking(res, controller.signal);
      tracker = { controller, finished };
      await finished;
      tracker = undefined;
      return;
    }
    if (usb) {
      res.writeHead(409).end("A conexão USB está em uso.");
      return;
    }
    if (active || tuner || openingTuner) {
      res.writeHead(409).end("Já existe uma execução no robô.");
      return;
    }
    active = true;
    const controller = new AbortController();
    cancelActive = () => controller.abort();
    res.on("close", () => controller.abort());
    let robot;
    let stopProgram;
    let startSent = false;
    let terminal;
    try {
      let json = "";
      for await (const chunk of req) {
        json += chunk;
        if (json.length > 60_000) throw Error("Programa muito grande.");
      }
      const plan = JSON.parse(json);
      const isLibrary = req.url === "/api/rdk/library";
      const isLua =
        Object.hasOwn(plan, "script") || Object.hasOwn(plan, "slot");
      if (isLibrary) {
        if (!["list", "load", "save", "delete"].includes(plan.action))
          throw Error("Operação de memória inválida.");
      } else if (isLua) {
        if (plan.slot === undefined) luaSource(plan.script);
        else validSlot(plan.slot);
        if (
          plan.markers &&
          (!Array.isArray(plan.markers) ||
            plan.markers.length > 400 ||
            !plan.markers.every(
              (mark) =>
                mark &&
                Array.isArray(mark.blocks) &&
                mark.blocks.length <= 4 &&
                mark.blocks.every(
                  (block) => typeof block === "string" && block.length <= 128,
                ),
            ))
        )
          throw Error("Mapeamento Lua dos blocos inválido.");
      } else validate(plan);
      await releaseTracker();
      const key = await robotKey();
      const { signal } = controller;
      const host =
        (isLua || isLibrary ? "" : plan.host) || (await discovery(signal));
      const open = async () => {
        robot = new Robot(host);
        if ((await robot.request("NET AUTH " + key, 2500)) !== "OK")
          throw Error("Falha de autenticação.");
      };
      const request = async (command, requestSignal = signal) => {
        for (let attempt = 0; ; attempt++) {
          requestSignal.throwIfAborted();
          try {
            if (!robot) await open();
            if (
              command.startsWith("PROG START ") ||
              command.startsWith("LUA RUN ")
            ) {
              requestSignal.throwIfAborted();
              startSent = true;
            }
            return await robot.request(command, 950);
          } catch (error) {
            robot?.close();
            robot = undefined;
            const transient =
              [
                "ETIMEDOUT",
                "ECONNRESET",
                "ECONNREFUSED",
                "EHOSTUNREACH",
              ].includes(error.code) ||
              error.message === "Conexão com o ESP32 encerrada.";
            if (!transient || attempt >= 3) throw error;
            await delay(150, undefined, { signal: requestSignal });
          }
        }
      };
      const id = randomInt(1, 0x1000000);
      if (isLibrary) {
        try {
          const result = await library(request, id, plan);
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          });
          res.end(JSON.stringify(result));
        } catch (error) {
          if (!res.destroyed) {
            res.writeHead(400, {
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
            });
            res.end(JSON.stringify(errorEvent(error)));
          }
        }
        return;
      }
      stopProgram = async () => {
        const stopSignal = AbortSignal.timeout(4500);
        const answer = await request(
          `${isLua ? "LUA" : "PROG"} STOP ${id}`,
          stopSignal,
        );
        if (answer !== "OK" || !isLua) return answer;
        for (;;) {
          const [header, state, , ...sample] = (
            await request(`LUA POLL ${id}`, stopSignal)
          ).split(",");
          if (
            header === "LR" &&
            state !== "RUN" &&
            motorSnapshot(sample).motors.every(({ power }) => power === 0)
          )
            return "OK";
          await delay(45, undefined, { signal: stopSignal });
        }
      };
      res.writeHead(200, streamHeaders);
      const emit = (event) => {
        if (!res.destroyed) res.write(encodeEvent(event));
      };
      await (isLua ? executeLua : execute)(plan, { request }, signal, emit, id);
      terminal = { type: "done" };
    } catch (error) {
      if (!controller.signal.aborted) terminal = errorEvent(error);
    } finally {
      if (controller.signal.aborted) {
        let stopped = !startSent;
        if (stopProgram && startSent) {
          try {
            stopped = (await stopProgram()) === "OK";
          } catch {
            stopped = false;
          }
        }
        terminal = {
          type: "error",
          message: stopped
            ? "Execução interrompida"
            : "Parada sem confirmação. O ESP32 pode continuar executando.",
        };
      }
      robot?.close();
      active = false;
      cancelActive = undefined;
      if (!res.destroyed && terminal) {
        if (!res.headersSent) res.writeHead(200, streamHeaders);
        res.end(encodeEvent(terminal));
      }
    }
  };
  return {
    name: "rdk-robot-bridge",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
