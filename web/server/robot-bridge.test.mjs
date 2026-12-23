import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import test from "node:test";
import { execute, robotBridge, track } from "./robot-bridge.mjs";

const settings = "CFG4,574,8,100,2,0,0.3,8,0,1,0,0,45,45,45,45,0";
const idleTelemetry = ["A2", 80, ...Array(16).fill(0)].join(",");

test("libera a telemetria para a USB e bloqueia novas sessões Wi-Fi até desconectar", async () => {
  let middleware;
  robotBridge().configureServer({
    middlewares: {
      use: (handler) => {
        middleware = handler;
      },
    },
  });

  function call(path, body = {}) {
    const req = Object.assign(Readable.from([JSON.stringify(body)]), {
      url: `/api/rdk/${path}`,
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "127.0.0.1:5194",
        origin: "http://127.0.0.1:5194",
      },
      socket: { remoteAddress: "127.0.0.1" },
    });
    const res = Object.assign(new EventEmitter(), {
      chunks: [],
      statusCode: 200,
      setHeader() {},
      writeHead(status) {
        this.statusCode = status;
        return this;
      },
      write(chunk) {
        this.chunks.push(chunk);
      },
      end(chunk) {
        if (chunk) this.write(chunk);
        this.destroyed = true;
        this.emit("close");
      },
    });
    return { res, finished: middleware(req, res, () => assert.fail(path)) };
  }

  const tracking = call("telemetry");
  const usb = call("usb");
  await Promise.all([tracking.finished, usb.finished]);
  assert.equal(tracking.res.destroyed, true);
  assert.deepEqual(usb.res.chunks, ['{"type":"ready"}\n']);

  for (const path of ["telemetry", "run", "library", "usb"]) {
    const busy = call(path);
    await busy.finished;
    assert.equal(busy.res.statusCode, 409);
  }
  const tuner = call("tuning", { action: "open" });
  await tuner.finished;
  assert.equal(tuner.res.statusCode, 400);

  usb.res.end();
  const next = call("usb");
  await next.finished;
  assert.deepEqual(next.res.chunks, ['{"type":"ready"}\n']);
  next.res.end();
});

test("grava todos os lotes no ESP32 antes de iniciar uma única vez", async () => {
  const commands = [];
  const events = [];
  const samples = [0, 0, 0, 0].flatMap(() => [0, 0, 0, 0]);
  const robot = {
    async request(command) {
      commands.push(command);
      if (command === "TUNE GETCFG4") return settings;
      if (command === "DEMO BATCH POLL") return idleTelemetry;
      if (command === "PROG INFO") return "PROG,1";
      if (command === "PROG POLL 42")
        return ["PR", "DONE", 3, 100, ...samples].join(",");
      if (command.startsWith("PROG ")) return "OK";
      throw Error(command);
    },
  };
  const steps = [
    { id: "a", kind: "motor_angle", motor: 1, value: 90 },
    { id: "b", kind: "motor_angle", motor: 1, value: 45 },
    { id: "c", kind: "motor_angle", motor: 2, value: 70 },
    { id: "light", kind: "light", value: "off" },
  ];
  await execute(
    {
      steps,
      profile: { track: 20, pwm: 40, wheels: [{ motor: 1 }, { motor: 2 }] },
    },
    robot,
    new AbortController().signal,
    (event) => events.push(event),
    42,
  );
  assert.deepEqual(commands.slice(2), [
    "PROG BEGIN 42 3",
    "PROG PUT 42 0 1 0 2 90 0 2 70 0 -1 0 0 -1 0 0",
    "PROG PUT 42 1 1 0 2 45 0 -1 0 0 -1 0 0 -1 0 0",
    "PROG PUT 42 2 4 0 -1 0 0 -1 0 0 -1 0 0 -1 0 0",
    "DEMO BATCH POLL",
    "PROG START 42",
    "PROG POLL 42",
  ]);
  assert.deepEqual(
    events.filter(({ type }) => type === "block").map(({ id }) => id),
    ["a", "c", "b", "light"],
  );
});

test("usa o RPM do bloco e inverte apenas um lado no giro", async () => {
  const commands = [];
  const robot = {
    async request(command) {
      commands.push(command);
      if (command === "TUNE GETCFG4") return settings;
      if (command === "DEMO BATCH POLL") return idleTelemetry;
      if (command === "PROG INFO") return "PROG,1";
      if (command === "PROG DRIVE RPM") return "DRIVE_RPM,1";
      if (command === "PROG POLL 42")
        return ["PR", "DONE", 4, 100, ...Array(16).fill(0)].join(",");
      return "OK";
    },
  };
  await execute(
    {
      steps: [
        { id: "forward", kind: "move", value: 10, rpm: 100 },
        { id: "right", kind: "turn", value: 90, rpm: 110 },
        { id: "left", kind: "turn", value: -90, rpm: 90 },
        { id: "reverse", kind: "move", value: -10 },
      ],
      profile: {
        track: 12.8,
        pwm: 40,
        wheels: [
          { motor: 1, side: "right", diameterCm: 3.2 },
          { motor: 2, side: "left", diameterCm: 2.2 },
          { motor: 3, side: "left", diameterCm: 3.2 },
          { motor: 4, side: "right", diameterCm: 2.2 },
        ],
      },
    },
    robot,
    new AbortController().signal,
    () => {},
    42,
  );
  assert.deepEqual(
    commands.filter((command) => command.startsWith("PROG PUT")),
    [
      "PROG PUT 42 0 5 0 2 358.09862 68.75 2 520.87072 100 2 358.09862 68.75 2 520.87072 100",
      "PROG PUT 42 1 5 0 2 -360 75.625 2 523.63636 110 2 360 75.625 2 -523.63636 110",
      "PROG PUT 42 2 5 0 2 360 61.875 2 -523.63636 90 2 -360 61.875 2 523.63636 90",
      "PROG PUT 42 3 5 0 2 -358.09862 55 2 -520.87072 80 2 -358.09862 55 2 -520.87072 80",
    ],
  );
});

test("requer firmware compatível antes de enviar um movimento em RPM", async () => {
  const commands = [];
  const robot = {
    async request(command) {
      commands.push(command);
      if (command === "TUNE GETCFG4") return settings;
      if (command === "PROG INFO") return "PROG,1";
      throw Error("ERR PLAN");
    },
  };
  await assert.rejects(
    execute(
      {
        steps: [{ id: "move", kind: "move", value: 10, rpm: 80 }],
        profile: {
          track: 11.24,
          pwm: 40,
          wheels: [{ motor: 1 }, { motor: 4 }],
        },
      },
      robot,
      new AbortController().signal,
      () => {},
      42,
    ),
    /Atualize o firmware/,
  );
  assert.deepEqual(commands, ["TUNE GETCFG4", "PROG INFO", "PROG DRIVE RPM"]);
});

for (const diagnostic of [
  {
    response: "WHY,POSITION_TIMEOUT,2,90,54.5,0,45",
    message: /M2 não estabilizou em 90°.*Posição: 54,5°.*erro: 35,5°.*PWM: 45%/,
  },
  {
    response: "WHY,TARGET_RANGE,2,36015,35985,0,0",
    message: /M2: o alvo absoluto de 36\.015° está fora do limite.*35\.985°/,
  },
  {
    response: "ERR PLAN",
    message:
      /Últimas leituras em controle de ângulo: M2: 54,5°, 0 RPM, PWM 45%/,
  },
]) {
  test(`diagnóstico de falha de ângulo (${diagnostic.response})`, async () => {
    let polls = 0;
    const idle = [0, 0, 0, 0];
    const robot = {
      async request(command) {
        if (command === "TUNE GETCFG4") return settings;
        if (command === "DEMO BATCH POLL") return idleTelemetry;
        if (command === "PROG INFO") return "PROG,1";
        if (command === "PROG WHY 42") return diagnostic.response;
        if (command === "PROG POLL 42") {
          return (
            ++polls === 1
              ? ["PR", "RUN", 1, 100, ...idle, 2, 54.5, 0, 45, ...idle, ...idle]
              : ["PR", "FAIL", 1, 160, ...idle, 0, 54.5, 0, 0, ...idle, ...idle]
          ).join(",");
        }
        return "OK";
      },
    };
    await assert.rejects(
      execute(
        {
          steps: [{ id: "angle", kind: "motor_angle", motor: 2, value: 90 }],
          profile: { track: 0, pwm: 40, wheels: [{ motor: 1 }, { motor: 2 }] },
        },
        robot,
        new AbortController().signal,
        () => {},
        42,
      ),
      diagnostic.message,
    );
  });
}

test("acompanha encoders ociosos com leituras assinadas sem enviar movimentos", async () => {
  const controller = new AbortController();
  const commands = [];
  const events = [];
  const motors = [180, 0, 0, -360].flatMap((angle) => [0, angle, 0, 0]);
  await assert.rejects(
    track(
      {
        async request(command) {
          commands.push(command);
          if (command === "TUNE GETCFG4") return settings;
          if (command === "DEMO BATCH POLL")
            return ["A2", 100, ...motors].join(",");
          throw Error(command);
        },
      },
      controller.signal,
      (event) => {
        events.push(event);
        if (event.type === "counts") controller.abort();
      },
    ),
    { name: "AbortError" },
  );
  assert.deepEqual(commands, ["TUNE GETCFG4", "DEMO BATCH POLL"]);
  assert.deepEqual(events[0], { type: "config", cpr: 574 });
  assert.deepEqual(
    events[1].motors.map(({ degrees }) => degrees),
    [180, 0, 0, -360],
  );
  assert.deepEqual(events[2], {
    type: "counts",
    timestamp: 100,
    counts: [287, 0, 0, -574],
  });
});
