import { describe, expect, it } from "vitest";
import { modelDrive, modelWheels } from "./modelDrive";
import { printable } from "./cad";
import { parseProject, serialize } from "./io";
import { volume } from "./mesh";
import { canPlace, History, key, makeBlock, type Cell } from "./model";
import { MOTOR32, moduleGridSnap, moduleSquares } from "./traction";

const body = makeBlock([0, 0, 0], "motor32");
const model = () => new Map([[key(body.position), body]]);

describe("Corpo1 do Motor 32 mm com encoder", () => {
  it("inclui um sólido imprimível e quadrados completos de 5 mm", async () => {
    expect(
      MOTOR32.parts
        .filter(({ printable }) => printable)
        .map(({ name }) => name),
    ).toEqual(["Corpo1"]);
    expect(
      MOTOR32.parts.some(
        ({ name, printable }) => !printable && name.startsWith("N20"),
      ),
    ).toBe(true);
    expect(
      MOTOR32.parts.some(
        ({ name, printable }) => !printable && name.startsWith("Roda"),
      ),
    ).toBe(true);
    for (const part of MOTOR32.parts) {
      expect(part.positions.every(Number.isFinite)).toBe(true);
      expect(
        part.indices.every((id) => id >= 0 && id < part.positions.length / 3),
      ).toBe(true);
    }
    expect(MOTOR32.bounds.min[1]).toBeLessThan(0);
    expect(canPlace(new Map(), [0, 0, 0], "motor32")).toBe(true);
    expect(MOTOR32.bodyBounds.max).toEqual([15, 15, 25]);
    expect(MOTOR32.grid).toHaveLength(64);
    for (const { corners } of MOTOR32.grid) {
      for (let i = 0; i < 4; i++) {
        expect(
          Math.hypot(
            ...corners[i].map((v, axis) => v - corners[(i + 1) % 4][axis]),
          ),
        ).toBe(5);
      }
    }
    const result = await printable(model());
    expect(result.report.ok).toBe(true);
    expect(volume(result.mesh)).toBeCloseTo(MOTOR32.bodyVolume, 2);
  });

  it("permite estender a peça por faces a partir da grade do Corpo1", async () => {
    const history = new History(model());
    expect(moduleGridSnap(body, [0.25, 3, 0.25], [0, 1, 0])).toEqual([
      0.5, 3, 0.5,
    ]);
    expect(moduleGridSnap(body, [1.5, 1.5, 0], [0, 0, -1])).toBeUndefined();
    expect(history.edit([5, 0, 0], true)).toBe(false);
    expect(
      history.edit([1, 3, 0], true, "cube", "#4381b6", 0, {
        offset: [0.1, 0, 0],
      }),
    ).toBe(false);
    expect(history.edit([0, 3, 0], true)).toBe(true);
    expect(history.edit([0, 4, 0], true)).toBe(true);
    expect(history.edit([-1, 4, 0], true)).toBe(true);
    expect(history.edit([-2, 5, 0], true)).toBe(false);
    expect(history.edit([0, 3, 0], false)).toBe(false);
    expect(history.move([0, 4, 0], [1, 3, 0], 0)).toBe(false);
    expect(history.move([0, 0, 0], [5, 0, 0], 0)).toBe(false);
    const reloaded = parseProject(serialize(history.blocks));
    expect(reloaded.size).toBe(4);
    const bad = JSON.parse(serialize(history.blocks));
    bad.blocks[1].y = 5;
    expect(() => parseProject(JSON.stringify(bad))).toThrow(/5 × 5 mm/);
    const result = await printable(reloaded);
    expect(result.report.ok).toBe(true);
    expect(volume(result.mesh)).toBeCloseTo(MOTOR32.bodyVolume + 375, 2);
  });

  it("permite encaixar pela face inclinada de um bloco conectado", () => {
    const history = new History(model());
    expect(history.edit([0, 3, 0], true, "wedge")).toBe(true);
    const n = Math.SQRT1_2;
    expect(
      history.edit([0, 3, 1], true, "cube", "#4381b6", 0, {
        up: [0, n, n],
        offset: [0, n / 2, n / 2 - 1],
      }),
    ).toBe(true);
    expect(parseProject(serialize(history.blocks)).size).toBe(3);
  });

  it("move os encaixes junto com o corpo rotacionado", () => {
    const rotated = makeBlock([6, 0, 6], "motor32", "#4381b6", 1);
    const base = new Map([[key(rotated.position), rotated]]);
    const top = moduleSquares(rotated).find(({ normal }) => normal[1] === 1)!;
    const target = top.center.map(Math.floor) as unknown as Cell;
    expect(moduleGridSnap(rotated, top.center, top.normal)).toEqual(top.center);
    expect(canPlace(base, target, "cube")).toBe(true);
    expect(canPlace(base, [0, 3, 0], "cube")).toBe(false);
  });

  it("abre um projeto salvo antes da correção da posição da roda", () => {
    const history = new History(model());
    expect(history.edit([0, 3, 0], true)).toBe(true);
    const project = JSON.parse(serialize(history.blocks));
    project.modules[MOTOR32.id] =
      "332606d1fb9bfa6d2c667fb82667cd6eceaa5a1f94d9d6090c494c1238efd0da";
    const reopened = parseProject(JSON.stringify(project));
    expect(reopened).toEqual(history.blocks);
    expect(JSON.parse(serialize(reopened)).modules[MOTOR32.id]).toBe(
      MOTOR32.sourceSha256,
    );
  });
});

it("mede 112,4 mm entre os centros das rodas do chassi e conserva os canais no JSON", () => {
  const left = makeBlock([0, 0, -2], "motor32", undefined, 3);
  const right = makeBlock([9, 0, 0], "motor32", undefined, 1);
  const history = new History(
    new Map([
      [key(left.position), left],
      [key(right.position), right],
    ]),
  );
  expect(history.assignMotor(left.position, { channel: 3, side: "left" })).toBe(
    true,
  );
  expect(
    history.assignMotor(right.position, { channel: 3, side: "right" }),
  ).toBe(false);
  expect(
    history.assignMotor(right.position, { channel: 1, side: "right" }),
  ).toBe(true);
  const project = serialize(history.blocks);
  expect(JSON.parse(project).schemaVersion).toBe(5);
  expect(parseProject(project)).toEqual(history.blocks);
  expect(modelDrive(modelWheels(history.blocks))?.track).toBeCloseTo(11.24);
  history.undo();
  expect(modelDrive(modelWheels(history.blocks))?.problem).toBeTruthy();
  history.redo();
  expect(modelDrive(modelWheels(history.blocks))?.problem).toBeNull();
  expect(history.move(right.position, [10, 0, 1], 1)).toBe(true);
  expect(history.blocks.get("10,0,1")?.motor).toEqual({
    channel: 1,
    side: "right",
  });
  expect(modelDrive(modelWheels(history.blocks))?.track).toBeCloseTo(11.74);
  expect(modelWheels(parseProject(project)).map((w) => w.diameterCm)).toEqual([
    2.2, 2.2,
  ]);
  expect(
    history.assignMotor(left.position, {
      channel: 3,
      side: "left",
      diameterCm: 3.2,
    }),
  ).toBe(true);
  const saved = parseProject(serialize(history.blocks));
  expect(
    modelWheels(saved).find((w) => w.block.motor?.channel === 3)?.diameterCm,
  ).toBe(3.2);
  history.undo();
  expect(modelWheels(history.blocks).every((w) => w.diameterCm === 2.2)).toBe(
    true,
  );
  const invalid = JSON.parse(project);
  invalid.blocks[1].motor.diameterCm = 0;
  expect(() => parseProject(JSON.stringify(invalid))).toThrow(/rodas/);
  delete invalid.blocks[1].motor.diameterCm;
  invalid.blocks[1].motor.channel = 3;
  expect(() => parseProject(JSON.stringify(invalid))).toThrow(/distintos/);
});
