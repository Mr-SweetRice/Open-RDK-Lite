import { it, expect, describe } from "vitest";
import {
  makeBlock,
  key,
  History,
  type Cell,
  directions,
  type Blocks,
} from "./model";
import {
  surfacePose,
  orientVector,
  transformPoint,
  isGridPose,
  validPose,
} from "./orientation";
import { polygons } from "./shapes";
import { normal, volume } from "./mesh";
import { printable } from "./cad";
import { serialize, parseProject } from "./io";
const map = (...b: ReturnType<typeof makeBlock>[]): Blocks =>
  new Map(b.map((x) => [key(x.position), x]));
describe("Base alinhada à face de suporte", () => {
  for (const n of directions)
    for (let r = 0; r < 4; r++)
      it(`prisma na face ${n}, giro ${r}`, async () => {
        const c: Cell = [n[0], 2 + n[1], n[2]];
        const center: Cell = [
          0.5 + n[0] * 0.5,
          2.5 + n[1] * 0.5,
          0.5 + n[2] * 0.5,
        ];
        const pose = surfacePose(n, c, center, "wedge", r, true),
          block = makeBlock(c, "wedge", "#4381b6", r, pose);
        expect(isGridPose(pose)).toBe(true);
        expect(orientVector([0, 1, 0], r, pose)).toEqual(n);
        const base = polygons(block)[0];
        const faceNormal = normal(base[0], base[1], base[2]);
        expect(
          faceNormal.map((v) => v / Math.hypot(...faceNormal) || 0),
        ).toEqual(n.map((v) => -v || 0));
        expect(transformPoint([0.5, 0, 0.5], block)).toEqual(center);
        const result = await printable(map(makeBlock([0, 2, 0]), block));
        expect(result.report.problems).toEqual([]);
        expect(volume(result.mesh)).toBeCloseTo(187.5);
      });
  it("encosta a base na face inclinada do prisma, sem sobrepor o suporte", async () => {
    const n: Cell = [0, Math.SQRT1_2, Math.SQRT1_2],
      center: Cell = [0.5, 2.5, 0.5],
      cell: Cell = [0, 3, 0];
    const pose = surfacePose(n, cell, center, "wedge", 0, false);
    const block = makeBlock(cell, "wedge", "#4381b6", 0, pose);
    const p = transformPoint([0.5, 0, 0.5], block);
    p.forEach((v, i) => expect(v).toBeCloseTo(center[i]));
    const result = await printable(map(makeBlock([0, 2, 0], "wedge"), block));
    expect(result.report.problems).toEqual([]);
    expect(volume(result.mesh)).toBeCloseTo(125, 3);
  });
  it("salva orientação, cor e deslocamento; desfaz e refaz a colocação", () => {
    const h = new History(),
      pose = surfacePose([1, 0, 0], [1, 2, 0], [1, 2.5, 0.5], "wedge", 2, true);
    h.edit([1, 2, 0], true, "wedge", "#e35d5b", 2, pose);
    const saved = serialize(h.blocks);
    expect(JSON.parse(saved).schemaVersion).toBe(4);
    expect(parseProject(saved)).toEqual(h.blocks);
    h.undo();
    expect(h.blocks.size).toBe(0);
    h.redo();
    expect(serialize(h.blocks)).toBe(saved);
  });
  it.each([
    { up: [0, 0, 0] },
    { up: [0, 2, 0] },
    { up: [0, 1] },
    { offset: [0, Infinity, 0] },
  ])("rejeita orientação inválida: %j", (pose) =>
    expect(validPose(pose as never)).toBe(false),
  );
});
