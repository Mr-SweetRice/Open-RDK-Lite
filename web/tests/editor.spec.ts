import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const cube = { type: "cube", x: 0, y: 0, z: 0 };
const project = (blocks: unknown[]) =>
  JSON.stringify({ schemaVersion: 1, blockSizeMm: 5, blocks });

test("move e levanta uma peça com as setas antes de confirmar", async ({
  page,
}) => {
  await page.addInitScript(
    (draft) => {
      if (!localStorage.getItem("robot-builder-v1"))
        localStorage.setItem("robot-builder-v1", draft);
    },
    project([cube]),
  );
  await page.goto("/#modelagem");
  await page.getByRole("button", { name: "Centralizar", exact: true }).click();
  await page.keyboard.press("m");
  const canvas = (await page.locator("canvas").boundingBox())!;
  const x = canvas.x + canvas.width / 2;
  const y = canvas.y + canvas.height / 2;
  await page.mouse.move(x, y);
  await expect(page.locator(".coordinates")).toContainText(
    "Selecionar para mover",
  );
  await page.mouse.click(x, y);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(page.locator(".coordinates")).toContainText("1 · 1 · -1");
  const readCells = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("robot-builder-v1")!).blocks.map(
        ({ x, y, z }) => [x, y, z],
      ),
    );
  expect(await readCells()).toEqual([[0, 0, 0]]);
  await page.keyboard.press("Enter");
  await expect.poll(readCells).toEqual([[1, 1, -1]]);
  await expect(page.getByTestId("block-count")).toHaveText("1");
  await page.keyboard.press("Control+z");
  await expect.poll(readCells).toEqual([[0, 0, 0]]);
});

test("fluxo 3D completo, câmera, histórico, JSON, autosave e STL", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto("/#modelagem");
  const count = page.getByTestId("block-count");
  await expect(count).toHaveText("0");
  const canvas = page.locator("canvas");
  await expect(canvas).toBeVisible();
  const b = (await canvas.boundingBox())!;
  const x = b.x + b.width * 0.5,
    y = b.y + b.height * 0.58;
  await page.mouse.move(x, y);
  await expect(page.locator(".coordinates")).toContainText("Adicionar cubo");
  await page.mouse.click(x, y);
  await expect(count).toHaveText("1");
  await expect(
    page.getByRole("button", { name: "Exportar STL" }),
  ).toBeEnabled();
  await page.keyboard.press("Control+z");
  await expect(count).toHaveText("0");
  await page.keyboard.press("Control+Shift+z");
  await expect(count).toHaveText("1");
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Salvar projeto" }).click();
  const saved = await downloadEvent;
  const path = await saved.path();
  const data = JSON.parse(await readFile(path!, "utf8"));
  expect(data.blocks).toHaveLength(1);
  await page.getByRole("button", { name: "Centralizar", exact: true }).click();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.keyboard.press("i");
  await page.getByRole("button", { name: /Remover/ }).click();
  await page.mouse.move(b.x + b.width / 2 + 1, b.y + b.height / 2);
  await expect(page.locator(".coordinates")).toContainText("Remover bloco");
  await page.mouse.click(b.x + b.width / 2 + 1, b.y + b.height / 2);
  await expect(count).toHaveText("0");
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(count).toHaveText("1");
  await page.mouse.move(x, y);
  const beforeOrbit = await canvas.screenshot();
  await page.mouse.down({ button: "right" });
  await page.mouse.move(x + 90, y + 40, { steps: 12 });
  await page.mouse.up({ button: "right" });
  await expect(count).toHaveText("1");
  const afterOrbit = await canvas.screenshot();
  expect(afterOrbit.equals(beforeOrbit)).toBe(false);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(x + 150, y + 65, { steps: 10 });
  await page.mouse.up({ button: "middle" });
  const afterPan = await canvas.screenshot();
  expect(afterPan.equals(afterOrbit)).toBe(false);
  await page.mouse.wheel(0, 150);
  const afterZoom = await canvas.screenshot();
  expect(afterZoom.equals(afterPan)).toBe(false);
  await expect(count).toHaveText("1");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y + 20, { steps: 5 });
  await page.mouse.up();
  await expect(count).toHaveText("1");
  await page.getByRole("button", { name: "Novo projeto" }).click();
  await expect(count).toHaveText("0");
  await page.locator("input[type=file]").setInputFiles({
    name: "robo.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await expect(count).toHaveText("1");
  const stlEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportar STL" }).click();
  const stl = await stlEvent;
  expect(stl.suggestedFilename()).toBe("robo.stl");
  const bytes = await readFile((await stl.path())!);
  expect(bytes.readUInt32LE(80)).toBe(12);
  expect(bytes.length).toBe(684);
  await expect(page.locator(".canvas-footer")).toContainText(
    "Salvo neste navegador",
  );
  await page.reload();
  await expect(count).toHaveText("1");
  await page.getByRole("button", { name: "Centralizar", exact: true }).click();
  await page.screenshot({
    path: testInfo.outputPath("editor.png"),
    fullPage: true,
  });
  expect(errors).toEqual([]);
});
test("HTML independente funciona offline; colocação por face e 4.000 cubos na interface", async ({
  page,
  context,
}, testInfo) => {
  await context.setOffline(true);
  await page.goto(
    pathToFileURL(resolve("dist/index.html")).href + "#modelagem",
  );
  const count = page.getByTestId("block-count");
  await expect(count).toHaveText("0");
  const b = (await page.locator("canvas").boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height * 0.58);
  await expect(count).toHaveText("1");
  await page.getByRole("button", { name: "Centralizar", exact: true }).click();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.locator(".coordinates")).toContainText("Adicionar cubo");
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect(count).toHaveText("2");
  await expect(
    page.getByRole("button", { name: "Exportar STL" }),
  ).toBeEnabled();
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportar STL" }).click();
  const stl = await event;
  const bytes = await readFile((await stl.path())!);
  expect(bytes.readUInt32LE(80)).toBeGreaterThan(20);
  const large = Array.from({ length: 4000 }, (_, i) => ({
    ...cube,
    x: i % 20,
    y: Math.floor(i / 20) % 10,
    z: Math.floor(i / 200),
  }));
  page.once("dialog", (d) => d.accept());
  await page.locator("input[type=file]").setInputFiles({
    name: "grande.json",
    mimeType: "application/json",
    buffer: Buffer.from(project(large)),
  });
  await expect(count).toHaveText("4.000");
  await expect(
    page.getByRole("button", { name: "Exportar STL" }),
  ).toBeEnabled();
  await page.mouse.move(b.x + b.width / 2 + 1, b.y + b.height / 2);
  await expect(page.locator(".coordinates")).toContainText("Adicionar cubo");
  await page.mouse.click(b.x + b.width / 2 + 1, b.y + b.height / 2);
  await expect(count).toHaveText("4.001");
  await page.screenshot({
    path: testInfo.outputPath("4001-cubos.png"),
    fullPage: true,
  });
});
test("I abre as ferramentas dentro da área 3D e a página cabe na tela", async ({
  page,
}) => {
  for (const viewport of [
    { width: 1280, height: 650 },
    { width: 390, height: 650 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto("/#modelagem");
    const drawer = page.getByRole("complementary", {
      name: "Ferramentas de modelagem",
    });
    const button = page.getByRole("button", { name: /^Ferramentas/ });
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("i");
    await expect(drawer).toBeVisible();
    const stage = (await page.locator(".model-stage").boundingBox())!;
    const panel = (await drawer.boundingBox())!;
    expect(panel.y).toBeGreaterThan(stage.y);
    expect(panel.y + panel.height).toBeLessThanOrEqual(stage.y + stage.height);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight),
    ).toBe(viewport.height);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(viewport.width);
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await button.click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "Fechar ferramentas" }).click();
    await expect(drawer).toBeHidden();
  }
});

test("abre e fecha tela cheia sem sair da modelagem", async ({ page }) => {
  await page.goto("/#modelagem");
  const entry = page.getByRole("button", { name: "Tela cheia", exact: true });
  await entry.click();
  const exit = page.getByRole("button", {
    name: "Sair da tela cheia",
    exact: true,
  });
  await expect(exit).toHaveAttribute("aria-pressed", "true");
  expect(
    await page.evaluate(() =>
      Boolean(
        document.fullscreenElement ||
          document.querySelector(".model-fill-window"),
      ),
    ),
  ).toBe(true);
  await exit.click();
  await expect(entry).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("canvas")).toBeVisible();
});

test("grava edições e reproduz em loop sem alterar o projeto ou o histórico", async ({
  page,
}) => {
  await page.goto("/#modelagem");
  const canvas = page.locator("canvas");
  await expect(canvas).toBeVisible();
  const b = (await canvas.boundingBox())!;
  const count = page.getByTestId("block-count");
  await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.62);
  await expect(count).toHaveText("1");
  await page.getByRole("button", { name: "Time-lapse", exact: true }).click();
  await page.getByRole("button", { name: "Gravar", exact: true }).click();
  await page.mouse.click(b.x + b.width * 0.63, b.y + b.height * 0.66);
  await expect(count).toHaveText("2");
  await expect(page.locator(".model-timelapse-status")).toContainText(
    "1 alteração",
  );
  await page.getByRole("button", { name: "Encerrar gravação" }).click();

  await page.clock.install();
  await page.getByRole("button", { name: "Reproduzir em loop" }).click();
  await expect(count).toHaveText("1");
  await page.mouse.click(b.x + b.width * 0.65, b.y + b.height * 0.75);
  await expect(
    page.getByRole("button", { name: "Desfazer", exact: true }),
  ).toBeDisabled();
  await page.clock.runFor(500);
  await expect(count).toHaveText("2");
  await page.clock.runFor(850);
  await expect(count).toHaveText("1");
  await page.clock.runFor(360);
  await expect(count).toHaveText("2");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Reproduzir em loop" }),
  ).toBeEnabled();
  await expect(count).toHaveText("2");
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(count).toHaveText("1");
});

test("importação inválida preserva projeto; confirmação protege alterações; partes separadas bloqueiam STL", async ({
  page,
}) => {
  await page.goto("/#modelagem");
  const input = page.locator("input[type=file]"),
    count = page.getByTestId("block-count");
  await input.setInputFiles({
    name: "ok.json",
    mimeType: "application/json",
    buffer: Buffer.from(project([cube])),
  });
  await expect(count).toHaveText("1");
  await input.setInputFiles({
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from(project([cube, cube])),
  });
  await expect(page.getByRole("status")).toContainText("duplicados");
  await expect(count).toHaveText("1");
  await input.setInputFiles({
    name: "separados.json",
    mimeType: "application/json",
    buffer: Buffer.from(project([cube, { ...cube, x: 3 }])),
  });
  await expect(count).toHaveText("2");
  await expect(
    page.getByRole("button", { name: "Exportar STL" }),
  ).toBeDisabled();
  await expect(page.locator(".validation")).toContainText("2 partes separadas");
  await page.keyboard.press("i");
  await page.getByRole("button", { name: "Adicionar", exact: false }).click();
  const b = (await page.locator("canvas").boundingBox())!;
  await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.65);
  await expect(count).toHaveText("3");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "Novo projeto" }).click();
  await expect(count).toHaveText("3");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Novo projeto" }).click();
  await expect(count).toHaveText("0");
});
