import data from "./assets/traction-n20.json";
import motor32 from "./assets/motor32-corpo1.json";
import controller from "./assets/controlador-corpo6.json";
import type { Block, Cell } from "./model";
import { transformPoint, isGridPose, orientVector } from "./orientation";
import { polygons } from "./shapes";
export const TRACTION = data;
export const MOTOR32 = motor32;
export const CONTROLLER = controller;
const GRID_MODULES = { motor32: MOTOR32, controller: CONTROLLER };
export const MODULES = { traction: TRACTION, ...GRID_MODULES };
export type ModuleShape = keyof typeof MODULES;
export function isGridModule(type: unknown): type is keyof typeof GRID_MODULES {
  return type === "motor32" || type === "controller";
}
export function isWheelModule(type: unknown): type is "traction" | "motor32" {
  return type === "traction" || type === "motor32";
}
export function isModule(type: unknown): type is ModuleShape {
  return type === "traction" || isGridModule(type);
}
export function supportsModuleSource(
  type: ModuleShape,
  sha256: unknown,
): boolean {
  if (sha256 === MODULES[type].sourceSha256) return true;
  // The wheel correction preserves Corpo1 and every attachment in older projects.
  return (
    type === "motor32" &&
    sha256 ===
      "332606d1fb9bfa6d2c667fb82667cd6eceaa5a1f94d9d6090c494c1238efd0da"
  );
}
export const MODULE_LIMIT = 32;
const epsilon = 1e-7;
export function modulePoint(point: readonly number[], block: Block): Cell {
  return transformPoint(point.map((v) => v / 5) as unknown as Cell, block);
}
export function blockBounds(block: Block, visual = false) {
  if (!isModule(block.type)) {
    if (isGridPose(block))
      return {
        min: [...block.position],
        max: block.position.map((v) => v + 1),
      };
    const points = polygons(block).flat();
    return {
      min: [0, 1, 2].map((i) => Math.min(...points.map((p) => p[i]))),
      max: [0, 1, 2].map((i) => Math.max(...points.map((p) => p[i]))),
    };
  }
  const asset = MODULES[block.type];
  const box = visual ? asset.bounds : asset.bodyBounds;
  const points: Cell[] = [];
  for (let x = 0; x < 2; x++)
    for (let y = 0; y < 2; y++)
      for (let z = 0; z < 2; z++)
        points.push(
          modulePoint(
            [
              x ? box.max[0] : box.min[0],
              y ? box.max[1] : box.min[1],
              z ? box.max[2] : box.min[2],
            ],
            block,
          ),
        );
  return {
    min: [0, 1, 2].map((a) => Math.min(...points.map((p) => p[a]))),
    max: [0, 1, 2].map((a) => Math.max(...points.map((p) => p[a]))),
  };
}

type AttachmentSquare = { corners: Cell[]; center: Cell; normal: Cell };
const bodyGrids = new WeakMap<Block, AttachmentSquare[]>();
export function moduleSquares(body: Block) {
  if (!isGridModule(body.type)) return [];
  const cached = bodyGrids.get(body);
  if (cached) return cached;
  const squares = GRID_MODULES[body.type].grid.map(({ corners, normal }) => {
    const world = corners.map((p) => modulePoint(p, body));
    const center = world[0].map(
      (v, i) => (v + world[2][i]) / 2,
    ) as unknown as Cell;
    return {
      corners: world,
      center,
      normal: orientVector(normal as unknown as Cell, body.rotation, body),
    };
  });
  bodyGrids.set(body, squares);
  return squares;
}

export function moduleGridSnap(
  body: Block,
  point: Cell,
  normal: Cell,
): Cell | undefined {
  const square = moduleSquares(body).find((square) =>
    square.normal.every(
      (v, i) =>
        Math.abs(v - normal[i]) < epsilon &&
        Math.abs(square.center[i] - point[i]) <=
          (v === 0 ? 0.5 + epsilon : epsilon),
    ),
  );
  return square?.center;
}

export function fitsModuleSquare(
  block: Block,
  squares: ReturnType<typeof moduleSquares>,
) {
  if (!isGridPose(block)) return false;
  const base = transformPoint([0.5, 0, 0.5], block);
  const up = orientVector([0, 1, 0], block.rotation, block);
  return squares.some(({ center, normal }) =>
    normal.every(
      (v, i) => up[i] === v && Math.abs(base[i] - center[i]) < epsilon,
    ),
  );
}
