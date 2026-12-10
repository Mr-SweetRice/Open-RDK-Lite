import { expect, test, type Page } from "@playwright/test";
import type { serialization } from "blockly/core";
import { writeFile } from "node:fs/promises";

// Run with M1/M4 connected and the wheels suspended.
test.skip(process.env.RDK_WIFI_CHECK !== "1", "Requer o robô na bancada");

type Block = serialization.blocks.State;
type Trace = {
  type: string;
  id?: string;
  counts?: number[];
  cpr?: number;
  value?: string;
  motors?: { mode: number; power: number }[];
};
type Recorded = Trace & { receivedAt: number };

const profile = { track: 11.24, pwm: 40, wheels: [{ motor: 1 }, { motor: 4 }] };
const block = (type: string, id: string, fields?: Block["fields"]): Block => ({
  type: `rdk_${type}`,
  id,
  fields,
});
const chain = ([first, ...rest]: Block[]): Block =>
  rest.length ? { ...first, next: { block: chain(rest) } } : first;
const body = (header: Block, ...commands: Block[]): Block => ({
  ...header,
  inputs: { DO: { block: chain(commands) } },
});
const workspace = (blocks: Block[]) => ({
  blocks: { languageVersion: 0, blocks },
});

async function loadProgram(
  page: Page,
  steps: Block[],
  functions: Block[] = [],
) {
  await page.addInitScript(
    ({ main, definitions, fixture }) => {
      localStorage.setItem("rdk-lite-blocks-v1", JSON.stringify(main));
      localStorage.setItem(
        "rdk-lite-functions-v1",
        JSON.stringify(definitions),
      );
      localStorage.setItem(
        "rdk-lite-robot-profile-v1",
        JSON.stringify(fixture),
      );
    },
    {
      main: workspace([chain([block("start", "inicio"), ...steps])]),
      definitions: workspace(functions),
      fixture: profile,
    },
  );
  await page.goto("/#programacao");
}

async function observeEvents(page: Page) {
  const events: Recorded[] = [];
  await page.exposeFunction("recordRobotEvent", (event: Recorded) =>
    events.push(event),
  );
  await page.evaluate(() => {
    const record = (
      window as typeof window & {
        recordRobotEvent: (event: Recorded) => Promise<void>;
      }
    ).recordRobotEvent;
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (input !== "/api/rdk/run" || !response.body) return response;
      const reader = response
        .clone()
        .body!.pipeThrough(new TextDecoderStream())
        .getReader();
      void (async () => {
        let pending = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          pending += value;
          const lines = pending.split("\n");
          pending = lines.pop() ?? "";
          for (const line of lines)
            void record({
              ...JSON.parse(line),
              receivedAt: performance.now(),
            }).catch(() => {});
        }
      })().catch(() => {});
      return response;
    };
  });
  return events;
}

test("executa funções aninhadas, repetição, espera, luz, avanço, ré e giros pelo Wi-Fi", async ({
  page,
}, testInfo) => {
  test.setTimeout(70_000);
  const wait = block("wait", "espera", { SECONDS: 0.4 });
  const lights = body(
    block("function", "luzes", { NAME: "Luzes" }),
    block("light", "ciano", { LIGHT: "#26e2e9" }),
    wait,
    block("light", "lima", { LIGHT: "#c7f45b" }),
  );
  const route = body(
    block("function", "trajeto", { NAME: "Trajeto" }),
    body(
      block("repeat", "repetir", { TIMES: 2 }),
      block("call", "chamarluzes", { NAME: "Luzes" }),
      block("motor_add", "m1ida", { MOTOR: "1", VALUE: 45 }),
      block("move", "avanco", { CM: 5, DIRECTION: "forward" }),
      block("motor_add", "m1volta", { MOTOR: "1", VALUE: -45 }),
      block("move", "recuo", { CM: 5, DIRECTION: "reverse" }),
      block("turn", "direita", { DEG: 30, DIRECTION: "right" }),
      block("turn", "esquerda", { DEG: 30, DIRECTION: "left" }),
      block("light", "off", { LIGHT: "off" }),
    ),
  );
  await loadProgram(
    page,
    [block("call", "chamartrajeto", { NAME: "Trajeto" })],
    [lights, route],
  );
  await page.getByRole("button", { name: "Funções", exact: true }).click();
  await expect(page.getByText("Definir função", { exact: true })).toHaveCount(
    2,
  );

  const trace = await observeEvents(page);
  const reply = page.waitForResponse((r) => r.url().endsWith("/api/rdk/run"));
  await page.getByRole("button", { name: "Executar", exact: true }).click();
  await (await reply).finished();
  await expect.poll(() => trace.at(-1)?.type).toMatch(/^(done|error)$/);
  const report = testInfo.outputPath("telemetria-wifi.json");
  await writeFile(report, JSON.stringify({ profile, trace }, null, 2));
  await testInfo.attach("telemetria-wifi", {
    contentType: "application/json",
    path: report,
  });
  expect(trace.at(-1)).toMatchObject({ type: "done" });
  await expect(page.getByText("Programa concluído no robô")).toBeVisible();
  const arrived = trace.filter(({ type }) => type === "block");
  const sequence = [
    "ciano",
    "espera",
    "lima",
    "m1ida",
    "avanco",
    "m1volta",
    "recuo",
    "direita",
    "esquerda",
    "off",
  ];
  expect(arrived.map(({ id }) => id)).toEqual([...sequence, ...sequence]);
  for (let index = 0; index < arrived.length; index++) {
    if (arrived[index].id === "espera")
      expect(
        arrived[index + 1].receivedAt - arrived[index].receivedAt,
      ).toBeGreaterThanOrEqual(315);
  }
  const colors = ["#26e2e9", "#c7f45b", "off"];
  expect(
    trace.filter(({ type }) => type === "light").map(({ value }) => value),
  ).toEqual([...colors, ...colors]);
  const powers = trace.flatMap(({ motors }) =>
    motors ? [motors.map(({ power }) => power)] : [],
  );
  for (const motor of [0, 3]) {
    expect(powers.some((frame) => frame[motor] > 0)).toBe(true);
    expect(powers.some((frame) => frame[motor] < 0)).toBe(true);
  }
  expect(powers.every(([, m2, m3]) => m2 === 0 && m3 === 0)).toBe(true);
  expect(powers.at(-1)).toEqual([0, 0, 0, 0]);
});

test("Parar interrompe um bloco em andamento e permite executar de novo", async ({
  page,
}) => {
  await loadProgram(page, [
    block("motor_rpm", "rpm", { MOTOR: "1", SIGN: "1", VALUE: 80, SECONDS: 2 }),
  ]);
  const trace = await observeEvents(page);
  await page.getByRole("button", { name: "Executar", exact: true }).click();
  await expect
    .poll(() =>
      trace.some(({ motors }) => motors?.[0].mode === 1 && motors[0].power > 0),
    )
    .toBe(true);
  await page.getByRole("button", { name: "Parar", exact: true }).click();
  await expect(page.getByText("Execução interrompida")).toBeVisible();
  await page.getByRole("button", { name: "Executar", exact: true }).click();
  await expect(page.getByText("Programa concluído no robô")).toBeVisible({
    timeout: 9000,
  });
});
