import { test, expect } from "@playwright/test";
import { PNG } from "pngjs";
import { readFile } from "node:fs/promises";
import { PerspectiveCamera, Vector3 } from "three";
function greenPixels(buffer: Buffer) {
  const png = PNG.sync.read(buffer);
  let n = 0;
  for (let i = 0; i < png.data.length; i += 4) {
    const [r, g, b] = png.data.subarray(i, i + 3);
    if (g > r * 1.15 && g > b * 1.05 && g > 80) n++;
  }
  return n;
}
test("a base segue a face e o fantasma permanece ao girar com mouse parado", async ({
  page,
}, info) => {
  await page.goto("/#modelagem");
  await page.locator("input[type=file]").setInputFiles({
    name: "suporte.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        blockSizeMm: 5,
        blocks: [{ type: "cube", x: 0, y: 2, z: 0 }],
      }),
    ),
  });
  await page.keyboard.press("i");
  await page
    .getByRole("button", { name: "Prisma triangular", exact: true })
    .click();
  const canvas = page.locator("canvas"),
    b = (await canvas.boundingBox())!;
  const camera = new PerspectiveCamera(42, b.width / b.height, 0.05, 100000),
    target = new Vector3(0.5, 2.5, 0.5);
  camera.position
    .copy(target)
    .add(new Vector3(1, 0.9, 1.25).normalize().multiplyScalar(20));
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const face = new Vector3(1, 2.5, 0.5).project(camera);
  const x = b.x + ((face.x + 1) * b.width) / 2,
    y = b.y + ((1 - face.y) * b.height) / 2;
  await page.mouse.move(x, y);
  await expect(page.locator(".coordinates")).toContainText("1 · 2 · 0");
  expect(greenPixels(await canvas.screenshot())).toBeGreaterThan(15);
  for (let i = 1; i <= 4; i++) {
    await page.keyboard.press("q");
    await expect(page.getByRole("button", { name: /Girar/ })).toContainText(
      `${(i % 4) * 90}°`,
    );
    // Screenshots on successive frames verify visible rendered pixels, not an internal flag.
    for (let f = 0; f < 3; f++)
      expect(greenPixels(await canvas.screenshot())).toBeGreaterThan(15);
  }
  await page.getByRole("button", { name: /Girar/ }).click();
  expect(greenPixels(await canvas.screenshot())).toBeGreaterThan(15);
  await page.mouse.click(x, y);
  await expect(page.getByTestId("block-count")).toHaveText("2");
  await expect(
    page.getByRole("button", { name: "Exportar STL" }),
  ).toBeEnabled();
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Salvar projeto" }).click();
  const downloaded = await event;
  const data = JSON.parse(await readFile((await downloaded.path())!, "utf8"));
  const wedge = data.blocks.find((p: { type: string }) => p.type === "wedge");
  expect(data.schemaVersion).toBe(4);
  expect(wedge).toMatchObject({ x: 1, y: 2, z: 0, up: [1, 0, 0], rotation: 1 });
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("block-count")).toHaveText("1");
  await page.keyboard.press("Control+Shift+z");
  await expect(page.getByTestId("block-count")).toHaveText("2");
  await page.getByRole("button", { name: "Novo projeto" }).click();
  await page.locator("input[type=file]").setInputFiles({
    name: "orientado.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await expect(
    page.getByRole("button", { name: "Exportar STL" }),
  ).toBeEnabled();
  await page.screenshot({
    path: info.outputPath("base-na-face.png"),
    fullPage: true,
  });
});
