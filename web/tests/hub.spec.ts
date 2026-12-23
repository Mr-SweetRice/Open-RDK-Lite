import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/rdk/telemetry", (route) =>
    route.fulfill({ status: 409 }),
  );
});

test("Controlador lê e salva o nome e a rede pelo USB no Hub", async ({
  page,
}) => {
  await page.addInitScript(() => {
    let reader!: ReadableStreamDefaultController<Uint8Array>;
    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        reader = controller;
      },
    });
    let name = "526f626f";
    let ssid = "526564652041";
    const writable = new WritableStream<Uint8Array>({
      write(frame) {
        const size = frame[4];
        const command = new TextDecoder().decode(frame.slice(5, 5 + size));
        let reply = "ERR";
        if (command === "WIFI GET CONFIG") reply = `WC1,${ssid},192.168.1.20,0`;
        if (command === "CONTROLLER NAME GET") reply = `NAME,${name}`;
        if (command === "WIFI SCAN") reply = "OK";
        if (command === "WIFI SCAN STATUS") reply = "SCAN,2";
        if (command === "WIFI SCAN GET 0") reply = "AP,526564652042,-52";
        if (command === "WIFI SCAN GET 1") reply = "AP,526564652042,-75";
        if (command.startsWith("CONTROLLER NAME SET ")) {
          name = command.split(" ")[3];
          reply = "OK";
        }
        if (command.startsWith("WIFI SET ")) {
          ssid = command.split(" ")[2];
          reply = "OK";
        }
        const encoded = new TextEncoder().encode(reply);
        reader.enqueue(
          Uint8Array.of(
            170,
            85,
            170,
            85,
            encoded.length,
            ...encoded,
            ...frame.slice(5 + size),
          ),
        );
      },
    });
    Object.defineProperty(navigator, "serial", {
      value: {
        requestPort: async () =>
          Object.assign(new EventTarget(), {
            readable,
            writable,
            open: async () => {},
            close: async () => {},
          }),
      },
    });
  });
  await page.goto("/");
  await page.getByRole("link", { name: "Controlador" }).click();
  await page.getByRole("button", { name: "Conectar por USB" }).click();
  await expect(page.getByLabel("Nome", { exact: true })).toHaveValue("Robo");
  await page.getByLabel("Nome", { exact: true }).fill("Robô de teste");
  await page.getByRole("button", { name: "Salvar nome" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Nome salvo no controlador.",
  );
  await page.getByRole("button", { name: "Buscar redes" }).click();
  await expect(
    page.getByRole("option", { name: "Rede B (-52 dBm)" }),
  ).toHaveCount(1);
  await page.getByLabel("Redes disponíveis").selectOption("Rede B");
  await expect(page.getByLabel("Rede de 2,4 GHz")).toHaveValue("Rede B");
  await page.getByLabel("Senha WPA2").fill("senha-teste");
  await page.getByRole("button", { name: "Salvar e conectar" }).click();
  await expect(page.getByRole("status")).toHaveText("Rede salva e conectada.");
  await expect(page.getByLabel("Senha WPA2")).toHaveValue("");
});

test("Hub offline abre as três áreas e conserva os blocos editados", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  const networkRequests: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) networkRequests.push(request.url());
  });
  await context.setOffline(true);
  await page.goto(pathToFileURL(resolve("dist/index.html")).href);
  await expect(page).toHaveTitle("RDK Lite Hub");
  await expect(
    page.getByRole("heading", { name: "Projete e programe seu robô." }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Abrir modelagem" }).click();
  await expect(
    page.getByRole("heading", { name: "Modelagem 3D" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Programação", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Programação em blocos" }),
  ).toBeVisible();

  const blocks = page.locator("svg.blocklySvg .blocklyBlockCanvas [data-id]");
  await expect(blocks).toHaveCount(6);
  await page.getByRole("treeitem", { name: "Movimento" }).click();
  const block = await page
    .locator(".blocklyFlyout [data-id]")
    .first()
    .boundingBox();
  const area = await page.locator(".program-workspace:visible").boundingBox();
  if (!block || !area) throw Error("Área de blocos ou paleta indisponível");
  await page.mouse.move(block.x + 8, block.y + 15);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.65, area.y + 186, {
    steps: 15,
  });
  await page.mouse.up();
  await expect(blocks).toHaveCount(7);
  await page.getByRole("button", { name: "Excluir bloco selecionado" }).click();
  await expect(blocks).toHaveCount(6);
  await page.mouse.click(area.x + area.width * 0.75, area.y + 150);

  const repeatCount = page
    .locator(".blocklyText")
    .getByText("4", { exact: true });
  await repeatCount.click();
  const field = page.locator(".blocklyHtmlInput");
  await field.fill("2");
  await field.press("Enter");
  await expect(
    page.locator(".blocklyText").getByText("2", { exact: true }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Início", exact: true }).click();
  await page.getByRole("link", { name: "Programar em blocos" }).click();
  await expect(
    page.locator(".blocklyText").getByText("2", { exact: true }),
  ).toBeVisible();

  const play = page.getByRole("button", { name: "Executar", exact: true });
  await expect(play).toBeDisabled();
  await expect(page.getByText(/Abra o Hub pelo servidor local/)).toBeVisible();
  await expect(page.locator(".robot-arena")).toHaveCount(0);
  expect(errors).toEqual([]);
  expect(networkRequests).toEqual([]);
});

test("Funções ficam em outra aba e executam os blocos de motor do programa", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem(
      "rdk-lite-blocks-v1",
      JSON.stringify({
        blocks: {
          languageVersion: 0,
          blocks: [
            {
              type: "rdk_start",
              x: 36,
              y: 42,
              next: {
                block: { type: "rdk_call", fields: { NAME: "Dar uma volta" } },
              },
            },
          ],
        },
      }),
    );
    localStorage.setItem(
      "rdk-lite-functions-v1",
      JSON.stringify({
        blocks: {
          languageVersion: 0,
          blocks: [
            {
              type: "rdk_function",
              x: 36,
              y: 42,
              fields: { NAME: "Dar uma volta" },
              inputs: {
                DO: {
                  block: {
                    type: "rdk_motor_add",
                    fields: { MOTOR: "1", VALUE: 360 },
                  },
                },
              },
            },
          ],
        },
      }),
    );
  });
  await page.route("**/api/rdk/run", async (route) => {
    expect(route.request().postDataJSON().script).toContain(
      'robo.lote{[1]={"incremento", 360}}',
    );
    await route.fulfill({
      contentType: "application/x-ndjson",
      body: '{"type":"done"}\n',
    });
  });
  await page.goto("/#programacao");
  await expect(
    page.getByText("Ao iniciar", { exact: true }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Funções", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Funções", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const editor = page.locator(".program-workspace:visible");
  await editor.getByRole("treeitem", { name: "Motores", exact: true }).click();
  await expect(
    editor.locator(".blocklyFlyout .blocklyBlockCanvas > [data-id]"),
  ).toHaveCount(5);
  await expect(editor.getByText("Ao iniciar", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Executar", exact: true }).click();
  await expect(
    page.getByText("Programa concluído no robô", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Configuração do robô", { exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".program-target input")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Robô via Wi-Fi usa descoberta automática e conserva o perfil salvo", async ({
  page,
}) => {
  const profile = { track: 18, pwm: 35, wheels: [{ motor: 3 }, { motor: 4 }] };
  await page.addInitScript((stored) => {
    localStorage.setItem("rdk-lite-robot-profile-v1", JSON.stringify(stored));
  }, profile);
  await page.route("**/api/rdk/run", async (route) => {
    const request = route.request().postDataJSON();
    expect(request.script).toContain("robo.configurar(18, 0, 0, 2.2, -2.2)");
    const motion = request.script
      .split("\n")
      .filter((line: string) => /robo\.(avancar|girar)\(/.test(line));
    expect(motion.length).toBeGreaterThan(0);
    expect(motion.every((line: string) => line.endsWith(", 80)"))).toBe(true);
    await route.fulfill({
      contentType: "application/x-ndjson",
      body: '{"type":"done"}\n',
    });
  });
  await page.goto("/#programacao");
  await expect(page.getByRole("combobox", { name: "Executar em" })).toHaveCount(
    0,
  );
  await expect(
    page.getByText("Configuração do robô", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Executar", exact: true }).click();
  await expect(page.getByText("Programa concluído no robô")).toBeVisible();
});

test("Pista e Debug acompanham os encoders ociosos, durante e depois da execução", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "rdk-lite-robot-profile-v1",
      JSON.stringify({
        track: 18,
        pwm: 35,
        wheels: [{ motor: 1 }, { motor: 4 }],
      }),
    );
    const networkFetch = window.fetch;
    window.fetch = (input, init) => {
      const idle = input === "/api/rdk/telemetry";
      if (!idle && input !== "/api/rdk/run") return networkFetch(input, init);
      const dataset = document.documentElement.dataset;
      const counter = idle ? "trackingConnections" : "programConnections";
      dataset[counter] = String(Number(dataset[counter] ?? 0) + 1);
      const channel = idle ? "test-idle-sample" : "test-run-sample";
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder();
          const receive = (event: Event) => {
            const sample = (event as CustomEvent).detail;
            controller.enqueue(encoder.encode(JSON.stringify(sample) + "\n"));
            if (sample.type === "done") {
              close();
            }
          };
          const close = () => {
            window.removeEventListener(channel, receive);
            init?.signal?.removeEventListener("abort", close);
            controller.close();
          };
          window.addEventListener(channel, receive);
          init?.signal?.addEventListener("abort", close, { once: true });
          controller.enqueue(encoder.encode('{"type":"config","cpr":100}\n'));
        },
      });
      return Promise.resolve(
        new Response(stream, {
          headers: { "Content-Type": "application/x-ndjson" },
        }),
      );
    };
  });
  const send = (channel: "idle" | "run", ...events: object[]) =>
    page.evaluate(
      ({ channel, events }) => {
        for (const detail of events)
          window.dispatchEvent(
            new CustomEvent(`test-${channel}-sample`, { detail }),
          );
      },
      { channel, events },
    );
  const counts = (position: number, timestamp: number) => ({
    type: "counts",
    counts: [position, 0, 0, position],
    timestamp,
  });

  await page.goto("/#programacao");
  const debug = page.getByRole("button", { name: "Debug" });
  const panel = page.getByRole("region", { name: "Telemetria dos motores" });
  await expect(panel).toBeHidden();
  await debug.click();
  await expect(
    panel.getByText("Aguardando telemetria do ESP32…"),
  ).toBeVisible();
  await expect(panel.getByRole("cell", { name: "—" })).toHaveCount(8);

  const motors = [
    { rpm: 58.5, degrees: 120.25 },
    { rpm: -31, degrees: -480 },
    { rpm: 0, degrees: 0 },
    { rpm: 12, degrees: 361.5 },
  ];
  await expect(page.locator("html")).toHaveAttribute(
    "data-tracking-connections",
    /[1-9]\d*/,
  );
  await send(
    "idle",
    {
      type: "motors",
      motors: motors.map((motor) => ({ ...motor, mode: 0, power: 0 })),
      timestamp: 100,
    },
    counts(1000, 100),
    counts(1100, 200),
  );
  await expect(panel.getByText("Leituras ao vivo")).toBeVisible();
  const expected = [
    ["58,5", "120,25"],
    ["-31,0", "-480,0"],
    ["0,0", "0,0"],
    ["12,0", "361,5"],
  ];
  for (const [index, values] of expected.entries()) {
    const row = panel
      .getByRole("row")
      .filter({ has: page.getByRole("rowheader", { name: `M${index + 1}` }) });
    await expect(row.getByRole("cell")).toHaveText(values);
  }

  const position = page.getByLabel("Posição estimada do robô");
  await expect(position).toContainText("6,91 cm");
  const idleConnections = Number(
    await page.locator("html").getAttribute("data-tracking-connections"),
  );
  await page.getByRole("button", { name: "Executar", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-program-connections",
    "1",
  );
  await send("run", counts(1100, 300), counts(1200, 400));
  await expect(position).toContainText("13,82 cm");
  await send("run", { type: "done" });
  await expect(page.getByText("Programa concluído no robô")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute(
    "data-tracking-connections",
    String(idleConnections + 1),
  );
  await send("idle", counts(1300, 500));
  await expect(position).toContainText("20,73 cm");
  await send("idle", counts(0, 100), counts(100, 200));
  await expect(position).toContainText("27,65 cm");
  await page.getByRole("button", { name: "Reiniciar pista" }).click();
  await expect(page.locator(".robot-arena polyline")).toHaveAttribute(
    "points",
    "153,139",
  );
  await send("idle", counts(200, 300));
  await expect(position).toContainText("6,91 cm");
});

test("usa os canais e a distância das rodas do modelador na programação", async ({
  page,
}) => {
  const motor32 = JSON.parse(
    readFileSync(resolve("src/modeling/assets/motor32-corpo1.json"), "utf8"),
  );
  await page.addInitScript(
    ({ id, sha }) => {
      if (!localStorage.getItem("robot-builder-v1")) {
        localStorage.setItem(
          "robot-builder-v1",
          JSON.stringify({
            schemaVersion: 3,
            blockSizeMm: 5,
            modules: { [id]: sha },
            blocks: [
              {
                type: "motor32",
                color: "#edb83f",
                rotation: 3,
                x: 0,
                y: 0,
                z: -2,
              },
              {
                type: "motor32",
                color: "#edb83f",
                rotation: 1,
                x: 9,
                y: 0,
                z: 0,
              },
            ],
          }),
        );
      }
    },
    { id: motor32.id, sha: motor32.sourceSha256 },
  );
  await page.goto("/#modelagem");
  await page.getByRole("button", { name: "Motores", exact: true }).click();
  const motors = page.getByRole("complementary", {
    name: "Motores e odometria",
  });
  await expect(motors).toBeVisible();
  await expect(page.locator(".wheel-channel-label")).toHaveText([
    "Roda 1",
    "Roda 2",
  ]);
  const rightLabel = page.getByRole("button", { name: "Configurar Roda 2" });
  await expect(rightLabel).toBeVisible();
  const marker = (await rightLabel.boundingBox())!;
  const wheelCenter = {
    x: marker.x + marker.width / 2,
    y: marker.y + marker.height + 4,
  };
  await page.mouse.move(wheelCenter.x, wheelCenter.y);
  await expect(page.locator(".coordinates")).toHaveText("Selecionar motor");
  await page.mouse.click(wheelCenter.x, wheelCenter.y);
  await expect(motors.getByLabel("Canal da roda 2")).toBeFocused();
  await expect(rightLabel).toHaveAttribute("data-selected", "true");
  await expect(page.getByTestId("block-count")).toHaveText("2");

  await page.getByRole("button", { name: "Configurar Roda 1" }).click();
  await expect(motors.getByLabel("Canal da roda 1")).toBeFocused();
  await motors.getByLabel("Canal da roda 1").selectOption("3");
  await motors.getByLabel("Lado da roda 1").selectOption("left");
  await expect(
    motors.getByLabel("Canal da roda 2").getByRole("option", { name: "M3" }),
  ).toHaveJSProperty("disabled", true);
  await motors.getByLabel("Canal da roda 2").selectOption("1");
  await motors.getByLabel("Lado da roda 2").selectOption("right");
  await expect(motors.getByLabel("Diâmetro da roda 1")).toHaveValue("2.2");
  await expect(motors.getByLabel("Diâmetro da roda 2")).toHaveValue("2.2");
  await expect(motors.getByRole("status")).toContainText("11,24 cm");
  await expect(page.locator(".wheel-channel-label")).toHaveText(["M3", "M1"]);
  await motors.getByRole("button", { name: "Fechar motores" }).click();
  await expect(motors).toBeHidden();
  await page.getByRole("button", { name: "Configurar M1" }).click();
  await expect(motors.getByLabel("Canal da roda 2")).toBeFocused();
  await expect(motors.getByLabel("Canal da roda 2")).toHaveValue("1");

  await page.route("**/api/rdk/run", async (route) => {
    const { script } = route.request().postDataJSON();
    const config = /robo\.configurar\(([^)]+)\)/
      .exec(script)![1]
      .split(",")
      .map(Number);
    expect(config[0]).toBeCloseTo(11.24);
    expect(config.slice(1)).toEqual([-2.2, 0, 2.2, 0]);
    const motors = Array.from({ length: 4 }, () => ({
      rpm: 0,
      degrees: 0,
      mode: 0,
      power: 0,
    }));
    await route.fulfill({
      contentType: "application/x-ndjson",
      body:
        [
          { type: "config", cpr: 100 },
          { type: "motors", motors, timestamp: 1 },
          { type: "counts", counts: [0, 0, 0, 0] },
          { type: "counts", counts: [-100, 0, 100, 0] },
          { type: "done" },
        ]
          .map((event) => JSON.stringify(event))
          .join("\n") + "\n",
    });
  });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("robot-builder-v1")!).schemaVersion,
      ),
    )
    .toBe(5);
  await page.getByRole("link", { name: "Programação", exact: true }).click();
  await expect(
    page.getByText(/11,24 cm entre rodas.*M3 à esquerda.*M1 à direita/),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Executar", exact: true }).click();
  await expect(page.getByText("Programa concluído no robô")).toBeVisible();
  await expect(page.getByLabel("Posição estimada do robô")).toContainText(
    "70,46°",
  );
});

test("Lua edita um rascunho, grava, carrega e executa o espaço da placa", async ({
  page,
}) => {
  const draft = "for i = 1, 2 do robo.esperar(0.1) end";
  const programs = new Map<number, { name: string; script: string }>();
  await page.route("**/api/rdk/library", async (route) => {
    const { action, slot, name, script } = route.request().postDataJSON();
    if (action === "save") programs.set(slot, { name, script });
    if (action === "delete") programs.delete(slot);
    await route.fulfill({
      json:
        action === "load"
          ? programs.get(slot)
          : action === "list"
            ? {
                slots: Array.from({ length: 8 }, (_, i) => ({
                  slot: i + 1,
                  name: programs.get(i + 1)?.name ?? "",
                })),
              }
            : { ok: true },
    });
  });
  await page.route("**/api/rdk/run", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ slot: 2 });
    await route.fulfill({
      contentType: "application/x-ndjson",
      body: '{"type":"done"}\n',
    });
  });
  await page.goto("/#programacao");
  await page.getByRole("button", { name: "Código Lua" }).click();
  const editor = page.getByRole("textbox", { name: "Código Lua do robô" });
  await editor.fill(draft);
  await page.getByLabel("Espaço na placa", { exact: true }).selectOption("2");
  await page.getByLabel("Nome do programa").fill("Espera");
  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Gravar na placa" }).click();
  await expect(page.getByText("Programa Lua gravado no ESP32.")).toBeVisible();
  await editor.fill("robo.esperar(5)");
  await page.getByRole("button", { name: "Carregar" }).click();
  await expect(editor).toHaveValue(draft);
  await page.getByRole("button", { name: "Executar salvo" }).click();
  await expect(page.getByText("Programa concluído no robô")).toBeVisible();
  await page.getByRole("button", { name: "Excluir" }).click();
  await expect(page.getByText("Programa excluído da placa.")).toBeVisible();
});

test("ajusta PID e faz ensaio M4 pelo painel Web", async ({ page }) => {
  const commands: string[] = [];
  await page.route("**/api/rdk/tuning", async (route) => {
    const { action, command } = route.request().postDataJSON();
    if (action === "open") return route.fulfill({ json: { token: 1 } });
    if (action === "close") return route.fulfill({ json: {} });
    if (command.startsWith("TUNE POLL ")) {
      const canal = command.split(" ")[2];
      return route.fulfill({
        json: { reply: `S1,${canal},100,1,80,77,5,45,8,-1` },
      });
    }
    commands.push(command);
    await route.fulfill({
      json: {
        reply:
          command === "TUNE GETCFG4"
            ? "CFG4,574,8,100,3,1,0.2,3,0,2,0.5,0.04,45,45,45,45,5"
            : "OK",
      },
    });
  });
  await page.goto("/#motores");
  await page.getByRole("button", { name: "Conectar por Wi-Fi" }).click();
  await expect(page.getByLabel("Contagens ×4 por volta")).toHaveValue("574");
  await page.getByLabel("Velocidade Kp").fill("0.25");
  await page.getByRole("button", { name: "Aplicar", exact: true }).click();
  await expect(page.getByText("Configuração aplicada.")).toBeVisible();
  await page.getByLabel("Motor", { exact: true }).selectOption("4");
  await page.getByLabel("Referência", { exact: true }).fill("80");
  await page.getByRole("button", { name: "Enviar referência" }).click();
  await expect(page.getByText("Referência enviada a M4.")).toBeVisible();
  await expect(page.getByText("77 RPM")).toBeVisible();
  await page.getByRole("button", { name: "Parar", exact: true }).click();
  await expect(page.getByText("Motores parados.")).toBeVisible();
  expect(commands).toContain(
    "TUNE CFG4 574 8 100 3 1 0.25 3 0 2 0.5 0.04 45 45 45 45 5",
  );
  expect(commands).toContain("TUNE RUN 4 1 80.0000");
  expect(commands.at(-1)).toBe("TUNE STOP");
});

test("configura o perfil do M1 e rejeita referências acima de 750 RPM", async ({
  page,
}) => {
  const commands: string[] = [];
  let profile = "M1PID,1,8,8,0.55,3.4,0,0.8,0.35,0.07";
  let hz = 500;
  await page.route("**/api/rdk/tuning", async (route) => {
    const { action, command } = route.request().postDataJSON();
    if (action === "open") return route.fulfill({ json: { token: 1 } });
    if (action === "close") return route.fulfill({ json: {} });
    if (command.startsWith("TUNE POLL "))
      return route.fulfill({ json: { reply: "S1,1,100,0,0,0,0,0,0,-1" } });
    commands.push(command);
    if (command.startsWith("SYS RATE ")) hz = Number(command.split(" ").at(-1));
    if (command.startsWith("TUNE M1 "))
      profile = "M1PID,1," + command.split(" ").slice(2).join(",");
    const reply =
      command === "TUNE GETCFG4"
        ? "CFG4,574,8,100,3,1,0.2,3,0,2,0.5,0.04,45,45,45,45,5"
        : command === "TUNE M1"
          ? profile
          : command === "SYS RATE"
            ? `RATE,${hz},500`
            : "OK";
    return route.fulfill({ json: { reply } });
  });
  await page.goto("/#motores");
  await page.getByRole("button", { name: "Conectar por Wi-Fi" }).click();
  await expect(
    page.getByRole("region", { name: "Perfil do M1" }),
  ).toBeVisible();
  await page
    .getByLabel("Frequência do controle", { exact: true })
    .selectOption("250");
  await expect(page.getByText("Controle ajustado para 250 Hz.")).toBeVisible();
  await page.getByLabel("M1 Kp de posição").fill("0.9");
  await page.getByRole("button", { name: "Aplicar ao M1" }).click();
  await expect(page.getByText("Perfil do M1 aplicado.")).toBeVisible();
  await page.getByLabel("Referência", { exact: true }).fill("751");
  await page.getByRole("button", { name: "Enviar referência" }).click();
  await expect(
    page.getByText("O M1 aceita referências entre −750 e 750 RPM."),
  ).toBeVisible();
  expect(commands).toContain("TUNE M1 8 8 0.55 3.4 0 0.9 0.35 0.07");
  expect(commands.some((command) => command.startsWith("TUNE RUN"))).toBe(
    false,
  );
});
