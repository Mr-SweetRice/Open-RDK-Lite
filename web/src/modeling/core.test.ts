import { describe, it, expect } from "vitest";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { type Cell, key, bounds, History, makeBlock } from "./model";
import { buildMesh, volume, type MeshData } from "./mesh";
import { validate } from "./validation";
import { weld } from "./cad";
import { serialize, parseProject, exportSTL } from "./io";
const blocks = (cells: Cell[]) =>
  new Map(cells.map((c) => [key(c), makeBlock(c)]));
const box = (x: number, y: number, z: number) =>
  blocks(
    Array.from(
      { length: x * y * z },
      (_, i) => [i % x, Math.floor(i / x) % y, Math.floor(i / (x * y))] as Cell,
    ),
  );
function readSTL(buffer: ArrayBuffer) {
  const geometry = new STLLoader().parse(buffer);
  geometry.computeBoundingBox();
  const attr = geometry.getAttribute("position");
  const mesh: MeshData = { vertices: [], triangles: [], owners: [] };
  for (let i = 0; i < attr.count; i++)
    mesh.vertices.push([attr.getX(i), attr.getY(i), attr.getZ(i)]);
  for (let i = 0; i < attr.count; i += 3)
    mesh.triangles.push([i, i + 1, i + 2]);
  const b = geometry.boundingBox!;
  return {
    dimensions: [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z],
    volume: volume(mesh),
    minZ: b.min.z,
    mesh: weld(mesh),
  };
}
describe("Malha e STL em milímetros", () => {
  it.each([
    [1, 1, 1, 12, 125],
    [2, 1, 1, 20, 250],
    [2, 2, 2, 48, 1000],
    [20, 1, 1, 164, 2500],
  ])(
    "%i × %i × %i: dimensões, faces, volume e releitura",
    async (x, y, z, faces, v) => {
      const b = box(x, y, z),
        m = buildMesh(b);
      expect(bounds(b).dimensions).toEqual([x * 5, y * 5, z * 5]);
      expect(m.triangles).toHaveLength(faces);
      expect(volume(m)).toBeCloseTo(v);
      expect(validate(b).ok).toBe(true);
      const read = readSTL(await exportSTL(b));
      expect(read.dimensions).toEqual([x * 5, z * 5, y * 5]);
      if (x === 1) expect(read.volume).toBeCloseTo(v);
      else expect(read.volume).toBeLessThan(v);
      expect(read.volume).toBeGreaterThan(v * 0.98);
      expect(
        validate(new Map(), read.mesh, {
          skipComponents: true,
          expectedVolume: read.volume,
        }).problems,
      ).toEqual([]);
      expect(read.minZ).toBe(0);
    },
  );
  it("compartilha vértices e exclui faces internas", () => {
    const m = buildMesh(box(2, 1, 1));
    expect(m.vertices).toHaveLength(12);
    expect(m.triangles).toHaveLength(20);
  });
  it("preserva cavidade fechada sem gravar sua superfície", async () => {
    const b = box(3, 3, 3);
    b.delete("1,1,1");
    expect(validate(b).ok).toBe(true);
    expect(buildMesh(b).triangles).toHaveLength(120);
    const { mesh, volume: material } = readSTL(await exportSTL(b));
    expect(material).toBeLessThan(3250);
    expect(material).toBeGreaterThan(3200);
    const cavity = mesh.vertices.filter(
      ([x, y, z]) =>
        x >= 5 && x <= 10 && y >= -10 && y <= -5 && z >= 5 && z <= 10,
    );
    expect(cavity).toHaveLength(8);
    expect(
      cavity.every((p) =>
        p.every((v) => Math.abs(v) === 5 || Math.abs(v) === 10),
      ),
    ).toBe(true);
  });
  it("preserva coordenadas horizontais negativas e posiciona a base elevada em zero", async () => {
    const b = blocks([
      [-4, 9, -2],
      [-3, 9, -2],
    ]);
    const read = readSTL(await exportSTL(b));
    expect(read.dimensions).toEqual([10, 5, 5]);
    expect(read.minZ).toBe(0);
    expect(read.volume).toBeGreaterThan(246);
    expect(read.volume).toBeLessThan(250);
  });
  it("bloqueia vazio e componentes separados", async () => {
    await expect(exportSTL(new Map())).rejects.toThrow();
    const b = blocks([
      [0, 0, 0],
      [2, 0, 0],
    ]);
    expect(validate(b).components).toBe(2);
    await expect(exportSTL(b)).rejects.toThrow(/separadas/);
  });
  it.each([
    [
      [0, 0, 0],
      [1, 1, 0],
    ],
    [
      [0, 0, 0],
      [1, 1, 1],
    ],
  ] as Cell[][])(
    "detecta contato apenas por aresta/vértice: %j",
    async (...cells) => {
      const b = blocks(cells);
      const report = validate(b);
      expect(report.ok).toBe(false);
      expect(report.problems.join(" ")).toMatch(/vértice/);
      expect(report.marked.size).toBeGreaterThan(0);
      await expect(exportSTL(b)).rejects.toThrow();
    },
  );
  it("detecta contato por aresta mesmo em um único componente conectado por outro caminho", () => {
    const b = blocks([
      [0, 0, 0],
      [1, 1, 0],
      [0, 0, -1],
      [1, 0, -1],
      [1, 1, -1],
    ]);
    const r = validate(b);
    expect(r.components).toBe(1);
    expect(r.ok).toBe(false);
    expect(r.problems.join(" ")).toMatch(/aresta/);
  });
  it("detecta vértice singular mesmo com conexão alternativa por faces", () => {
    const b = blocks([
      [0, 0, 0],
      [1, 1, 1],
      [-1, 0, 0],
      [-1, 1, 0],
      [-1, 2, 0],
      [0, 2, 0],
      [1, 2, 0],
      [1, 2, 1],
    ]);
    const r = validate(b);
    expect(r.components).toBe(1);
    expect(r.ok).toBe(false);
    expect(r.problems.join(" ")).toMatch(/vértice/);
  });
  it("rejeita superfície aberta, triângulos degenerados e orientação invertida", () => {
    const b = box(1, 1, 1);
    const m = buildMesh(b);
    m.triangles.pop();
    expect(validate(b, m).ok).toBe(false);
    const d = buildMesh(b);
    d.triangles[0] = [0, 0, 0];
    expect(validate(b, d).problems.join()).toMatch(/sem área/);
    const r = buildMesh(b);
    r.triangles[0].reverse();
    expect(validate(b, r).problems.join()).toMatch(/orientação/);
  });
  it("valida milhares de blocos", async () => {
    const b = box(20, 10, 20);
    expect(validate(b).ok).toBe(true);
    const material = readSTL(await exportSTL(b)).volume;
    expect(material).toBeLessThan(500000);
    expect(material).toBeGreaterThan(495000);
  }, 20000);
  it.each([false, true])(
    "grava a junção dos blocos na superfície (CAD: %s)",
    async (cad) => {
      const pose = cad ? { offset: [0, 0.1, 0] as const } : {};
      const b = new Map([
        ["0,0,0", makeBlock([0, 0, 0], "cube", undefined, 0, pose)],
        ["1,0,0", makeBlock([1, 0, 0], "cube", undefined, 0, pose)],
      ]);
      const result = readSTL(await exportSTL(b));
      expect(result.dimensions).toEqual([10, 5, 5]);
      expect(result.mesh.vertices).toContainEqual([5, -0.5, 4.75]);
      expect(result.mesh.vertices).toContainEqual([5, -0.5, 0.25]);
      expect(result.volume).toBeGreaterThan(246);
      expect(result.volume).toBeLessThan(250);
    },
  );
});
describe("Projetos e histórico", () => {
  it("JSON preserva construção, tamanho e esquema", () => {
    const b = blocks([
      [-2, 0, 3],
      [-2, 1, 3],
    ]);
    expect(parseProject(serialize(b))).toEqual(b);
    expect(JSON.parse(serialize(b))).toMatchObject({
      schemaVersion: 2,
      blockSizeMm: 5,
    });
  });
  it.each([
    "{}",
    "null",
    "não é JSON",
    JSON.stringify({ schemaVersion: 1, blockSizeMm: 10, blocks: [] }),
    JSON.stringify({
      schemaVersion: 1,
      blockSizeMm: 5,
      blocks: [{ type: "cube", x: 0, y: -1, z: 0 }],
    }),
    JSON.stringify({
      schemaVersion: 1,
      blockSizeMm: 5,
      blocks: [{ type: "cube", x: 0.1, y: 0, z: 0 }],
    }),
    JSON.stringify({
      schemaVersion: 1,
      blockSizeMm: 5,
      blocks: [
        { type: "cube", x: 0, y: 0, z: 0 },
        { type: "cube", x: 0, y: 0, z: 0 },
      ],
    }),
  ])("rejeita JSON inválido sem alterar projeto: %s", (text) => {
    const b = box(2, 2, 2),
      before = serialize(b);
    expect(() => parseProject(text)).toThrow();
    expect(serialize(b)).toBe(before);
  });
  it("adiciona, remove, desfaz, refaz e descarta ramo futuro", () => {
    const h = new History();
    h.edit([0, 0, 0], true);
    h.edit([1, 0, 0], true);
    h.edit([0, 0, 0], false);
    expect(h.blocks.size).toBe(1);
    h.undo();
    expect(h.blocks.size).toBe(2);
    h.undo();
    expect(h.blocks.size).toBe(1);
    h.redo();
    expect(h.blocks.size).toBe(2);
    h.redo();
    expect(h.blocks.has("0,0,0")).toBe(false);
    h.undo();
    h.edit([2, 0, 0], true);
    expect(h.future).toHaveLength(0);
  });
  it("impede duplicatas, remoção inexistente e coordenadas inválidas", () => {
    const h = new History();
    expect(h.edit([0, 0, 0], true)).toBe(true);
    expect(h.edit([0, 0, 0], true)).toBe(false);
    expect(h.edit([1, 0, 0], false)).toBe(false);
    expect(h.edit([0, -1, 0], true)).toBe(false);
    expect(h.edit([0.1, 0, 0], true)).toBe(false);
    expect(h.past).toHaveLength(1);
  });
});
