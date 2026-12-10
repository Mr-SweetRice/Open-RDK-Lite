import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { PNG } from "pngjs";
import { PerspectiveCamera, Vector3 } from "three";

test("Controlador mostra referências pretas e permite encaixar na lateral do Corpo6", async ({
  page,
}, info) => {
  await page.goto(
    pathToFileURL(resolve("dist/index.html")).href + "#modelagem",
  );
  await page.getByRole("button", { name: /^Ferramentas/ }).click();
  await page.getByRole("button", { name: "Controlador", exact: true }).click();
  const canvas = page.locator("canvas");
  const b = (await canvas.boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height * 0.6);
  await expect(page.getByTestId("block-count")).toHaveText("1");
  const stl = page.getByRole("button", { name: "Exportar STL" });
  await expect(stl).toBeEnabled();
  const download = async () => {
    const file = page.waitForEvent("download");
    await stl.click();
    return readFile((await (await file).path())!);
  };
  const full = await download();
  await page.getByRole("button", { name: "Centralizar", exact: true }).click();
  await page.getByRole("button", { name: "Fechar ferramentas" }).click();
  const assembled = await canvas.screenshot({
    path: info.outputPath("controlador.png"),
  });
  await page.getByRole("button", { name: /^Ferramentas/ }).click();
  await page
    .getByRole("checkbox", { name: "Mostrar componentes de referência" })
    .uncheck();
  await page.getByRole("button", { name: "Cubo", exact: true }).click();
  await page.getByRole("button", { name: "Fechar ferramentas" }).click();
  expect(assembled.equals(await canvas.screenshot())).toBe(false);
  expect(full.equals(await download())).toBe(true);
  await page.getByRole("button", { name: "Centralizar", exact: true }).click();
  const [body] = await page.evaluate(
    () => JSON.parse(localStorage.getItem("robot-builder-v1")!).blocks,
  );
  expect(body.type).toBe("controller");
  const target = new Vector3(body.x + 10, body.y + 2.5, body.z + 6);
  const camera = new PerspectiveCamera(42, b.width / b.height, 0.05, 100000);
  camera.position
    .copy(target)
    .add(new Vector3(1, 0.9, 1.25).normalize().multiplyScalar(50));
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const point = new Vector3(body.x + 10.5, body.y + 3.5, body.z + 12).project(
    camera,
  );
  const x = b.x + ((point.x + 1) * b.width) / 2;
  const y = b.y + ((1 - point.y) * b.height) / 2;
  await page.mouse.move(x, y);
  await expect(page.locator(".coordinates")).toContainText("Adicionar cubo");
  await page.mouse.click(x, y);
  await expect(page.getByTestId("block-count")).toHaveText("2");
  await expect(stl).toBeEnabled();
});

test("Corpo1 mostra a grade e permite estender a construção pelos blocos", async ({
  page,
}, info) => {
  await page.goto(
    pathToFileURL(resolve("dist/index.html")).href + "#modelagem",
  );
  await page.getByRole("button", { name: /^Ferramentas/ }).click();
  await page
    .getByRole("button", { name: "Motor 32 mm com encoder", exact: true })
    .click();
  const canvas = page.locator("canvas");
  const b = (await canvas.boundingBox())!;
  await page.mouse.click(b.x + b.width * 0.4, b.y + b.height * 0.58);
  await expect(page.getByTestId("block-count")).toHaveText("1");
  await expect(
    page.getByRole("button", { name: "Exportar STL" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Centralizar", exact: true }).click();
  await page.getByRole("button", { name: "Cubo", exact: true }).click();
  await page.mouse.move(b.x - 5, b.y + 5);
  const assembled = await canvas.screenshot({
    path: info.outputPath("motor32-conjunto.png"),
  });
  const readSTL = async () => {
    const event = page.waitForEvent("download");
    await page.getByRole("button", { name: "Exportar STL" }).click();
    return readFile((await (await event).path())!);
  };
  const withVisuals = await readSTL();
  const visuals = page.getByRole("checkbox", {
    name: "Mostrar componentes de referência",
  });
  await visuals.uncheck();
  const hidden = await canvas.screenshot();
  expect(assembled.equals(hidden)).toBe(false);
  expect(withVisuals.equals(await readSTL())).toBe(true);
  await page.getByRole("button", { name: "Centralizar", exact: true }).click();
  const png = PNG.sync.read(
    await canvas.screenshot({ path: info.outputPath("corpo1-grade.png") }),
  );
  let grid = 0;
  for (let i = 0; i < png.data.length; i += 4) {
    if (
      Math.abs(png.data[i] - 18) < 4 &&
      Math.abs(png.data[i + 1] - 57) < 4 &&
      Math.abs(png.data[i + 2] - 81) < 4
    )
      grid++;
  }
  expect(grid).toBeGreaterThan(5);
  await page.mouse.click(b.x + b.width * 0.82, b.y + b.height * 0.78);
  await expect(page.getByTestId("block-count")).toHaveText("1");

  const feedback = page.locator(".coordinates");
  let snapped = false;
  for (const [x, y] of [
    [0.5, 0.45],
    [0.47, 0.48],
    [0.53, 0.48],
    [0.45, 0.51],
    [0.54, 0.52],
  ]) {
    await page.mouse.move(b.x + b.width * x, b.y + b.height * y);
    if ((await feedback.textContent())?.includes("Adicionar cubo")) {
      await page.mouse.click(b.x + b.width * x, b.y + b.height * y);
      snapped = true;
      break;
    }
  }
  expect(snapped).toBe(true);
  await expect(page.getByTestId("block-count")).toHaveText("2");
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("robot-builder-v1") ?? "{}").blocks
            ?.length,
      ),
    )
    .toBe(2);
  const [body, block] = await page.evaluate(
    () => JSON.parse(localStorage.getItem("robot-builder-v1")!).blocks,
  );
  expect(block.y).toBe(body.y + 3);
  await page.keyboard.press("i");
  const target = new Vector3(body.x + 1.5, body.y + 1.5, body.z + 2.5);
  const camera = new PerspectiveCamera(42, b.width / b.height, 0.05, 100000);
  camera.position
    .copy(target)
    .add(new Vector3(1, 0.9, 1.25).normalize().multiplyScalar(20));
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const top = new Vector3(block.x + 0.5, block.y + 1, block.z + 0.5).project(
    camera,
  );
  const x = b.x + ((top.x + 1) * b.width) / 2;
  const y = b.y + ((1 - top.y) * b.height) / 2;
  await page.mouse.move(x, y);
  await expect(feedback).toContainText(
    `${block.x} · ${block.y + 1} · ${block.z}  /  Adicionar cubo`,
  );
  await page.mouse.click(x, y);
  await expect(page.getByTestId("block-count")).toHaveText("3");
  await expect(
    page.getByRole("button", { name: "Exportar STL" }),
  ).toBeEnabled();
});
test("módulo STEP offline: corpo imprimível, peças visuais, movimento e JSON", async ({
  page,
  context,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await context.setOffline(true);
  await page.goto(
    pathToFileURL(resolve("dist/index.html")).href + "#modelagem",
  );
  await page.getByRole("button", { name: /^Ferramentas/ }).click();
  await page.getByRole("button", { name: "Tração N20", exact: true }).click();
  const canvas = page.locator("canvas");
  const b = (await canvas.boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.4, b.y + b.height * 0.58);
  await expect(page.locator(".coordinates")).toContainText(
    "Adicionar tração N20",
  );
  await page.mouse.click(b.x + b.width * 0.4, b.y + b.height * 0.58);
  await expect(page.getByTestId("block-count")).toHaveText("1");
  await expect(
    page.getByRole("button", { name: "Exportar STL" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Centralizar", exact: true }).click();
  await page.mouse.move(b.x + 5, b.y + 5);
  await page.screenshot({
    path: info.outputPath("tracao-completa.png"),
    fullPage: true,
  });
  const full = await canvas.screenshot();
  await page
    .getByRole("checkbox", { name: "Mostrar componentes de referência" })
    .uncheck();
  const body = await canvas.screenshot();
  expect(body.equals(full)).toBe(false);
  await page.screenshot({
    path: info.outputPath("somente-corpo.png"),
    fullPage: true,
  });
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportar STL" }).click();
  const d = await event;
  const bytes = await readFile((await d.path())!);
  let min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity],
    vol = 0;
  for (let o = 84; o < bytes.length; o += 50) {
    const p = [0, 1, 2].map((i) =>
      [0, 1, 2].map((a) => bytes.readFloatLE(o + 12 + i * 12 + a * 4)),
    );
    p.forEach((v) =>
      v.forEach((n, a) => {
        min[a] = Math.min(min[a], n);
        max[a] = Math.max(max[a], n);
      }),
    );
    const [a, c, e] = p;
    vol +=
      (a[0] * (c[1] * e[2] - c[2] * e[1]) +
        a[1] * (c[2] * e[0] - c[0] * e[2]) +
        a[2] * (c[0] * e[1] - c[1] * e[0])) /
      6;
  }
  expect(max.map((v, i) => v - min[i])).toEqual([15, 25, 15]);
  expect(vol).toBeCloseTo(2507.60739, 2);
  expect(min[2]).toBe(0);
  await page
    .getByRole("checkbox", { name: "Mostrar componentes de referência" })
    .check();
  let saveEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Salvar projeto" }).click();
  let saved = await saveEvent;
  const project = JSON.parse(await readFile((await saved.path())!, "utf8"));
  expect(project.schemaVersion).toBe(3);
  expect(project.blocks[0].type).toBe("traction");
  await page.getByRole("button", { name: /^Mover/ }).click();
  await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5);
  await expect(page.locator(".coordinates")).toContainText(
    "Selecionar para mover",
  );
  await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.5);
  await page.keyboard.press("q");
  await page.mouse.move(b.x + b.width * 0.8, b.y + b.height * 0.75);
  await expect(page.locator(".coordinates")).toContainText(
    "Mover para esta posição",
  );
  await page.mouse.click(b.x + b.width * 0.8, b.y + b.height * 0.75);
  await expect(page.getByTestId("block-count")).toHaveText("1");
  saveEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Salvar projeto" }).click();
  saved = await saveEvent;
  const moved = JSON.parse(await readFile((await saved.path())!, "utf8"));
  expect(moved.blocks[0].rotation).toBe(1);
  expect(moved.blocks[0]).not.toEqual(project.blocks[0]);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+Shift+z");
  await page.getByRole("button", { name: "Novo projeto" }).click();
  await page.locator("input[type=file]").setInputFiles({
    name: "tracao.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(moved)),
  });
  await expect(page.getByTestId("block-count")).toHaveText("1");
  await expect(
    page.getByRole("button", { name: "Exportar STL" }),
  ).toBeEnabled();
  expect(errors).toEqual([]);
});
