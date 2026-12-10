import { expect, it } from "vitest";
import { printable } from "./cad";
import { parseProject, serialize } from "./io";
import { volume } from "./mesh";
import { History, key, makeBlock } from "./model";
import { CONTROLLER, moduleGridSnap } from "./traction";

it("exporta somente Corpo6 e aceita encaixes retangulares nas laterais", async () => {
  expect(
    CONTROLLER.parts.filter((part) => part.printable).map((part) => part.name),
  ).toEqual(["Corpo6"]);
  expect(
    CONTROLLER.parts
      .filter((part) => !part.printable)
      .map((part) => part.color),
  ).toEqual([[16, 17, 20]]);
  expect(CONTROLLER.bodyBounds.max).toEqual([100, 25, 60]);
  expect(CONTROLLER.grid).toHaveLength(192);
  expect(CONTROLLER.grid.every(({ normal }) => normal[1] === 0)).toBe(true);
  const body = makeBlock([0, 0, 0], "controller");
  const history = new History(new Map([[key(body.position), body]]));
  expect(moduleGridSnap(body, [10.5, 3.5, 12], [0, 0, 1])).toEqual([
    10.5, 3.5, 12,
  ]);
  expect(moduleGridSnap(body, [10.5, 5, 6.5], [0, 1, 0])).toBeUndefined();
  expect(history.edit([10, 5, 6], true)).toBe(false);
  expect(
    history.edit([10, 3, 12], true, "cube", "#4381b6", 0, { up: [0, 0, 1] }),
  ).toBe(true);
  expect(history.edit([10, 3, 13], true)).toBe(true);
  const model = await printable(parseProject(serialize(history.blocks)));
  expect(model.report.problems).toEqual([]);
  expect(volume(model.mesh)).toBeCloseTo(CONTROLLER.bodyVolume + 250, 2);
});
