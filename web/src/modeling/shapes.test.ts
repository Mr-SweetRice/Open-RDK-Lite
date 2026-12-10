import { describe, it, expect } from "vitest";
import { makeBlock, key, History, type Blocks, type Shape } from "./model";
import { buildMesh, volume } from "./mesh";
import { validate } from "./validation";
import { serialize, parseProject, exportSTL } from "./io";
import { SHAPES } from "./shapes";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
const map = (...b: ReturnType<typeof makeBlock>[]): Blocks =>
  new Map(b.map((v) => [key(v.position), v]));
describe("Formatos, rotação e união de faces parciais", () => {
  for (const s of SHAPES)
    for (let r = 0; r < 4; r++)
      it(`${s.label} ${r * 90}°: volume, superfície e STL`, async () => {
        const b = map(makeBlock([-2, 3, 4], s.type, "#e35d5b", r));
        expect(validate(b).problems).toEqual([]);
        expect(volume(buildMesh(b))).toBeCloseTo(s.volume * 125);
        const g = new STLLoader().parse(await exportSTL(b));
        g.computeBoundingBox();
        expect(g.boundingBox!.min.z).toBe(0);
        expect(g.boundingBox!.max.z).toBe(5);
        expect(g.boundingBox!.max.x - g.boundingBox!.min.x).toBe(5);
      });
  it.each(["wedge", "pyramid", "corner"] as Shape[])(
    "une %s ao cubo pela base",
    async (shape) => {
      const b = map(makeBlock([0, 0, 0]), makeBlock([0, 1, 0], shape));
      expect(validate(b).problems).toEqual([]);
      expect(volume(buildMesh(b))).toBeCloseTo(
        (1 + SHAPES.find((s) => s.type === shape)!.volume) * 125,
      );
      await expect(exportSTL(b)).resolves.toBeInstanceOf(ArrayBuffer);
    },
  );
  for (let r = 0; r < 4; r++)
    it(`une lateral triangular do prisma a cubo, rotação ${r}`, () => {
      const pos = r % 2 === 0 ? ([1, 0, 0] as const) : ([0, 0, 1] as const);
      const b = map(
        makeBlock([0, 0, 0], "wedge", "#4381b6", r),
        makeBlock(pos),
      );
      expect(validate(b).problems).toEqual([]);
      expect(volume(buildMesh(b))).toBeCloseTo(187.5);
    });
  it("não considera células adjacentes uma conexão quando só encostam em ponta", async () => {
    const b = map(makeBlock([0, 0, 0], "pyramid"), makeBlock([0, 1, 0]));
    expect(validate(b).components).toBe(2);
    await expect(exportSTL(b)).rejects.toThrow();
  });
  it("bloqueia pirâmides vizinhas encostadas só pela aresta da base", () => {
    const b = map(
      makeBlock([0, 0, 0], "pyramid"),
      makeBlock([1, 0, 0], "pyramid"),
    );
    expect(validate(b).ok).toBe(false);
    expect(validate(b).marked.size).toBeGreaterThan(0);
  });
  it("une prisma e canto com fronteira triangular parcialmente compartilhada", () => {
    const b = map(
      makeBlock([0, 0, 0], "wedge"),
      makeBlock([1, 0, 0], "corner"),
    );
    expect(validate(b).problems).toEqual([]);
  });
  it("grava as junções sem perfurar a quina entre a rampa e a lateral", async () => {
    const b = map(
      makeBlock([0, 0, 0]),
      makeBlock([1, 0, 0]),
      makeBlock([0, 1, 0], "wedge"),
      makeBlock([1, 1, 0], "wedge"),
    );
    const positions = new STLLoader()
      .parse(await exportSTL(b))
      .getAttribute("position");
    const seam = Array.from({ length: positions.count }, (_, i) => [
      positions.getX(i),
      positions.getY(i),
      positions.getZ(i),
    ]).filter(([x]) => x === 5);
    expect(
      seam.some(([, y, z]) => y > -0.4 && y < -0.2 && z > 0.4 && z < 9.5),
    ).toBe(true);
    expect(
      seam.some(([, y, z]) => y > -4.5 && y < -0.5 && z > 5 && z - y < 9.8),
    ).toBe(true);
  });
  it("exporta base com vários formatos e rotações", async () => {
    const b: Blocks = new Map();
    for (let x = 0; x < 4; x++)
      for (let z = 0; z < 4; z++) {
        b.set(`${x},0,${z}`, makeBlock([x, 0, z]));
        b.set(
          `${x},1,${z}`,
          makeBlock(
            [x, 1, z],
            SHAPES[(x + z) % 4].type,
            "#edb83f",
            (x + z) % 4,
          ),
        );
      }
    expect(validate(b).problems).toEqual([]);
    await expect(exportSTL(b)).resolves.toBeInstanceOf(ArrayBuffer);
  });
});
describe("Cores e projetos anteriores", () => {
  it("preserva formatos, cores e rotações no esquema 2", () => {
    const b = map(
      makeBlock([0, 0, 0], "wedge", "#edb83f", 3),
      makeBlock([1, 0, 0], "pyramid", "#9662cd", 1),
    );
    expect(parseProject(serialize(b))).toEqual(b);
  });
  it("abre esquema 1 com cubos azuis", () => {
    const b = parseProject(
      JSON.stringify({
        schemaVersion: 1,
        blockSizeMm: 5,
        blocks: [{ type: "cube", x: 0, y: 0, z: 0 }],
      }),
    );
    expect(b.get("0,0,0")).toEqual(makeBlock([0, 0, 0]));
  });
  it("pintar, remover, desfazer e refazer preservam todas as propriedades", () => {
    const h = new History();
    h.edit([0, 0, 0], true, "wedge", "#edb83f", 2);
    h.paint([0, 0, 0], "#e35d5b");
    h.undo();
    expect(h.blocks.get("0,0,0")!.color).toBe("#edb83f");
    h.redo();
    h.edit([0, 0, 0], false);
    h.undo();
    expect(h.blocks.get("0,0,0")).toEqual(
      makeBlock([0, 0, 0], "wedge", "#e35d5b", 2),
    );
  });
  it.each([
    { color: "red" },
    { rotation: 4 },
    { rotation: 0.5 },
    { type: "unknown" },
  ])("rejeita propriedades inválidas: %j", (patch) => {
    const data = JSON.parse(serialize(map(makeBlock([0, 0, 0]))));
    Object.assign(data.blocks[0], patch);
    expect(() => parseProject(JSON.stringify(data))).toThrow();
  });
});
