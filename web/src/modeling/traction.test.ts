import { describe, it, expect } from "vitest";
import { TRACTION, blockBounds } from "./traction";
import {
  makeBlock,
  key,
  type Blocks,
  History,
  bounds,
  canPlace,
} from "./model";
import { printable } from "./cad";
import { volume } from "./mesh";
import { serialize, parseProject, meshSTL } from "./io";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
const map = (...blocks: ReturnType<typeof makeBlock>[]): Blocks =>
  new Map(blocks.map((b) => [key(b.position), b]));
describe("Tração N20 importada do STEP", () => {
  it("une dois módulos através de uma ponte de cubos", async () => {
    const b = map(
      makeBlock([0, 1, 0], "traction"),
      makeBlock([8, 1, 0], "traction"),
    );
    for (let x = 3; x < 8; x++) b.set(`${x},1,1`, makeBlock([x, 1, 1]));
    const result = await printable(b);
    expect(result.report.problems).toEqual([]);
    expect(result.report.components).toBe(1);
  });
  it("valida 4.000 cubos conectados ao módulo CAD", async () => {
    const b = map(makeBlock([20, 1, 0], "traction"));
    for (let x = 0; x < 20; x++)
      for (let y = 0; y < 10; y++)
        for (let z = 0; z < 20; z++)
          b.set(`${x},${y},${z}`, makeBlock([x, y, z]));
    const result = await printable(b);
    expect(result.report.problems).toEqual([]);
    expect(volume(result.mesh)).toBeCloseTo(500000 + TRACTION.bodyVolume, 1);
  }, 20000);
  it("identifica exclusivamente Corpo:1 e mantém as outras 35 peças visuais", () => {
    expect(TRACTION.parts).toHaveLength(36);
    expect(
      TRACTION.parts.filter((p) => p.printable).map((p) => p.name),
    ).toEqual(["Corpo:1"]);
    expect(TRACTION.bodyBounds).toEqual({ min: [0, 0, 0], max: [15, 15, 25] });
  });
  for (let r = 0; r < 4; r++)
    it(`exporta só Corpo:1 na rotação ${r}`, async () => {
      const blocks = map(makeBlock([0, 1, 0], "traction", "#4381b6", r));
      const result = await printable(blocks);
      expect(result.report.problems).toEqual([]);
      expect(volume(result.mesh)).toBeCloseTo(TRACTION.bodyVolume, 2);
      const geometry = new STLLoader().parse(meshSTL(result.mesh));
      geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      expect(box.min.z).toBeCloseTo(0);
      expect([
        box.max.x - box.min.x,
        box.max.y - box.min.y,
        box.max.z - box.min.z,
      ]).toEqual(r % 2 ? [25, 15, 15] : [15, 25, 15]);
    });
  it("une um cubo encostado na face do corpo e remove a interface interna", async () => {
    const blocks = map(makeBlock([0, 1, 0], "traction"), makeBlock([-1, 1, 1]));
    const result = await printable(blocks);
    expect(result.report.problems).toEqual([]);
    expect(result.report.components).toBe(1);
    expect(volume(result.mesh)).toBeCloseTo(TRACTION.bodyVolume + 125, 2);
  });
  it("faz união booleana com sobreposição real sem somar o volume duas vezes", async () => {
    const blocks = map(makeBlock([0, 1, 0], "traction"), makeBlock([0, 1, 1]));
    const result = await printable(blocks);
    expect(result.report.problems).toEqual([]);
    expect(volume(result.mesh)).toBeLessThan(TRACTION.bodyVolume + 125 - 1);
    expect(volume(result.mesh)).toBeGreaterThanOrEqual(
      TRACTION.bodyVolume - 0.01,
    );
  });
  it("não considera motor e roda conectores entre corpos separados", async () => {
    const blocks = map(makeBlock([0, 1, 0], "traction"), makeBlock([0, 1, -3]));
    const result = await printable(blocks);
    expect(result.report.ok).toBe(false);
    expect(result.report.components).toBe(2);
  });
  it("mantém bloqueio de contato só por aresta na geometria final", async () => {
    const blocks = map(makeBlock([0, 1, 0], "traction"), makeBlock([-1, 0, 1]));
    const result = await printable(blocks);
    expect(result.report.ok).toBe(false);
  });
  it("preserva referência do módulo, cor e rotação no JSON e histórico", () => {
    const h = new History();
    h.edit([0, 1, 0], true, "traction", "#edb83f", 1);
    expect(parseProject(serialize(h.blocks))).toEqual(h.blocks);
    expect(h.move([0, 1, 0], [6, 1, 0], 2)).toBe(true);
    h.undo();
    expect(h.blocks.get("0,1,0")?.rotation).toBe(1);
    h.redo();
    expect(h.blocks.get("6,1,0")?.rotation).toBe(2);
    h.edit([6, 1, 0], false);
    h.undo();
    expect(h.blocks.get("6,1,0")?.type).toBe("traction");
  });
  it("rejeita módulo sobreposto ou abaixo do plano visual", () => {
    const blocks = map(makeBlock([0, 1, 0], "traction"));
    expect(canPlace(blocks, [0, 0, 0], "traction")).toBe(false);
    expect(canPlace(blocks, [1, 1, 0], "traction")).toBe(false);
    expect(canPlace(blocks, [8, 1, 0], "traction")).toBe(true);
  });
  it("contabiliza dimensões físicas do corpo e distingue as peças visuais", () => {
    const b = makeBlock([0, 1, 0], "traction");
    expect(bounds(map(b)).dimensions).toEqual([15, 15, 25]);
    expect(blockBounds(b, true).min[1]).toBeGreaterThan(0);
    expect(blockBounds(b, true).min[2]).toBeLessThan(0);
  });
  it("rejeita versão desconhecida do ativo sem substituir dados", () => {
    const p = JSON.parse(serialize(map(makeBlock([0, 1, 0], "traction"))));
    p.modules["traction-n20-v1"] = "outro";
    expect(() => parseProject(JSON.stringify(p))).toThrow(/versão/);
  });
});
