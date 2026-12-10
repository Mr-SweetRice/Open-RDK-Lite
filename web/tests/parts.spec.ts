import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
test("seleciona prisma, gira, colore, pinta e reabre o projeto", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/#modelagem");
  await page.getByRole("button", { name: /^Ferramentas/ }).click();
  await page
    .getByRole("button", { name: "Prisma triangular", exact: true })
    .click();
  await page.getByRole("button", { name: "Cor Amarelo", exact: true }).click();
  await page.getByRole("button", { name: /Girar/ }).click();
  const canvas = page.locator("canvas"),
    b = (await canvas.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.58);
  await expect(page.locator(".coordinates")).toContainText(
    "Adicionar prisma triangular",
  );
  await page.mouse.click(b.x + b.width / 2, b.y + b.height * 0.58);
  await expect(page.getByTestId("block-count")).toHaveText("1");
  let event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Salvar projeto" }).click();
  let d = await event;
  let data = JSON.parse(await readFile((await d.path())!, "utf8"));
  expect(data.schemaVersion).toBe(2);
  expect(data.blocks[0]).toMatchObject({
    type: "wedge",
    color: "#edb83f",
    rotation: 1,
  });
  await page.getByRole("button", { name: "Centralizar", exact: true }).click();
  await page.getByRole("button", { name: "Cor Roxo", exact: true }).click();
  await page.getByRole("button", { name: /^Pintar/ }).click();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 5);
  await expect(page.locator(".coordinates")).toContainText("Pintar bloco");
  await page.screenshot({
    path: info.outputPath("before-paint.png"),
    fullPage: true,
  });
  const before = await canvas.screenshot();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2 + 5);
  await page.mouse.move(b.x + 10, b.y + 10);
  expect((await canvas.screenshot()).equals(before)).toBe(false);
  await page.keyboard.press("Control+z");
  event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Salvar projeto" }).click();
  d = await event;
  data = JSON.parse(await readFile((await d.path())!, "utf8"));
  expect(data.blocks[0].color).toBe("#edb83f");
  await page.keyboard.press("Control+Shift+z");
  event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Salvar projeto" }).click();
  d = await event;
  data = JSON.parse(await readFile((await d.path())!, "utf8"));
  expect(data.blocks[0].color).toBe("#9662cd");
  await page.getByRole("button", { name: "Novo projeto" }).click();
  await page.locator("input[type=file]").setInputFiles({
    name: "cores.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await expect(page.getByTestId("block-count")).toHaveText("1");
  await expect(
    page.getByRole("button", { name: "Exportar STL" }),
  ).toBeEnabled();
  event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportar STL" }).click();
  d = await event;
  expect(d.suggestedFilename()).toBe("robo.stl");
  await page.getByRole("button", { name: "Pirâmide", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Pirâmide", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Canto", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Canto", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({
    path: info.outputPath("formatos-e-cores.png"),
    fullPage: true,
  });
  expect(errors).toEqual([]);
});
