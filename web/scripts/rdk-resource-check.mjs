import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { discovery, Robot } from "../server/robot-bridge.mjs";
import { upload, luaSource } from "../server/lua-bridge.mjs";

const names = [
  "encoders",
  "motors",
  "motor1",
  "motor2",
  "motor3",
  "motor4",
  "execution",
  "lua_vm",
  "mpu6050",
  "rdk_link",
  "IDLE0",
  "IDLE1",
];
const host = await discovery(AbortSignal.timeout(4000));
const key = (
  await readFile(new URL("../.rdk-device-key", import.meta.url), "utf8")
).trim();
const robot = new Robot(host);
const request = (command) => robot.request(command, 650);
let running;

async function snapshot() {
  const [prefix, time, free, minimum, largest] = (
    await request("SYS PERF")
  ).split(",");
  assert.equal(prefix, "SYS");
  const [
    tag,
    periodUs,
    startedUs,
    cycles,
    maxIntervalUs,
    maxWorkUs,
    overBudget,
  ] = (await request("SYS CONTROL")).split(",");
  assert.equal(tag, "CONTROL");
  const control = {
    periodUs: Number(periodUs),
    startedUs: Number(startedUs),
    cycles: Number(cycles),
    maxIntervalUs: Number(maxIntervalUs),
    maxWorkUs: Number(maxWorkUs),
    overBudget: Number(overBudget),
  };
  const tasks = {};
  for (const name of names) {
    const [type, actual, time, stack] = (
      await request("SYS TASK " + name)
    ).split(",");
    assert.equal(type, "TASK");
    assert.equal(actual, name);
    tasks[name] = { time: Number(time), stack: Number(stack) };
  }
  return {
    time: Number(time),
    free: Number(free),
    minimum: Number(minimum),
    largest: Number(largest),
    control,
    tasks,
  };
}

const elapsedCpu = (start, finish, name) =>
  Number(
    (
      (100 * ((finish.tasks[name].time - start.tasks[name].time) >>> 0)) /
      (finish.time - start.time)
    ).toFixed(2),
  );

function assertZero(motors, offset) {
  const values = [0, 1, 2, 3].map((motor) =>
    Number(motors[offset + motor * 4 + 3]),
  );
  assert.deepEqual(values, [0, 0, 0, 0]);
}

async function begin(script) {
  const id = randomInt(1, 0x1000000);
  await upload(request, id, luaSource(script));
  assert.equal(await request("LUA RUN " + id), "OK");
  running = id;
  return id;
}

async function measureWindow(id) {
  const start = await snapshot();
  for (let i = 0; i < 24; ++i) {
    if (id) {
      const sample = (await request("LUA POLL " + id)).split(",");
      assert.equal(sample[1], "RUN");
      assertZero(sample, 4);
    } else {
      assertZero((await request("DEMO BATCH POLL")).split(","), 2);
    }
    await delay(110);
  }
  const end = await snapshot();
  return {
    durationMs: Math.round((end.time - start.time) / 1000),
    freeBytes: end.free,
    minimumBytes: end.minimum,
    largestBlockBytes: end.largest,
    control: {
      targetHz: 1000000 / end.control.periodUs,
      measuredHz:
        (1000000 * ((end.control.cycles - start.control.cycles) >>> 0)) /
        (end.control.startedUs - start.control.startedUs),
      maxIntervalUs: end.control.maxIntervalUs,
      maxWorkUs: end.control.maxWorkUs,
      overBudgetCycles:
        (end.control.overBudget - start.control.overBudget) >>> 0,
    },
    cpuPercent: Object.fromEntries(
      names.map((name) => [name, elapsedCpu(start, end, name)]),
    ),
    stackFreeBytes: Object.fromEntries(
      names.map((name) => [name, end.tasks[name].stack]),
    ),
  };
}

async function waitTerminal(id) {
  for (let attempt = 0; attempt < 25; ++attempt) {
    const sample = (await request("LUA POLL " + id)).split(",");
    assertZero(sample, 4);
    if (sample[1] !== "RUN") {
      running = undefined;
      return sample[1];
    }
    await delay(40);
  }
  throw Error("O ESP32 não confirmou o encerramento do teste Lua.");
}

try {
  await robot.request("NET AUTH " + key, 2500);
  const idle = await measureWindow();
  const busy = await begin(
    "local n = 0\nwhile true do n = (n + 1) % 1000003 end",
  );
  const processing = await measureWindow(busy);
  assert.equal(await request("LUA STOP " + busy), "OK");
  assert.equal(await waitTerminal(busy), "STOP");
  const vmPeakBytes = Number((await request("LUA HEAP")).split(",")[1]);
  const bad = await begin('return string.rep("a", 2000000)');
  assert.equal(await waitTerminal(bad), "FAIL");
  const memoryError = await request("LUA FAIL " + bad);
  assert.match(memoryError, /memory/i);
  const recovered = await begin("assert(1 + 1 == 2)");
  assert.equal(await waitTerminal(recovered), "DONE");
  console.log(
    JSON.stringify(
      { host, idle, processing, vmPeakBytes, memoryError },
      null,
      2,
    ),
  );
} finally {
  if (running) await request("LUA STOP " + running).catch(() => {});
  robot.close();
}
