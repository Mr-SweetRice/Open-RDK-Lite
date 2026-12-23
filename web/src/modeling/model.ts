export type Cell = readonly [number, number, number];
import {
  blockBounds,
  fitsModuleSquare,
  isGridModule,
  isModule,
  isWheelModule,
  MODULE_LIMIT,
  moduleSquares,
  type ModuleShape,
} from "./traction";
import { isGridPose, type Pose, validPose } from "./orientation";
import { polygons } from "./shapes";
import { sharesFace } from "./polyMesh";
export type PrimitiveShape = "cube" | "wedge" | "pyramid" | "corner";
export type Shape = PrimitiveShape | ModuleShape;
export const MOTOR_CHANNELS = [1, 2, 3, 4] as const;
export type MotorAssignment = {
  channel: (typeof MOTOR_CHANNELS)[number];
  side: "left" | "right" | "auxiliary";
  diameterCm?: number;
};
export type Block = {
  position: Cell;
  type: Shape;
  color: string;
  rotation: number;
  motor?: MotorAssignment;
  up?: Cell;
  offset?: Cell;
};
export type Blocks = Map<string, Block>;
export const MODEL_STORAGE_KEY = "robot-builder-v1";
export const DEFAULT_COLOR = "#4381b6";
export const makeBlock = (
  position: Cell,
  type: Shape = "cube",
  color = DEFAULT_COLOR,
  rotation = 0,
  pose: Pose = {},
): Block => ({ position, type, color, rotation, ...pose });
export const SIZE = 5;
export const LIMIT = 20000;
export const key = (c: Cell) => c.join(",");
export const validCell = (c: Cell) =>
  c.every((n) => Number.isInteger(n) && Math.abs(n) <= 10000) && c[1] >= 0;
export const directions: Cell[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];
export const add = (a: Cell, b: Cell): Cell => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
export function bounds(blocks: Blocks, visual = false) {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (const c of blocks.values()) {
    const box = blockBounds(c, visual);
    box.min.forEach((v, i) => {
      min[i] = Math.min(min[i], v);
      max[i] = Math.max(max[i], box.max[i]);
    });
  }
  if (!blocks.size)
    return { min: [0, 0, 0], max: [0, 0, 0], dimensions: [0, 0, 0] };
  return { min, max, dimensions: max.map((v, i) => (v - min[i]) * SIZE) };
}
type Change = { cell: Cell; before?: Block; after?: Block };
type Edit = { changes: Change[] };
function overlapping(
  a: ReturnType<typeof blockBounds>,
  b: ReturnType<typeof blockBounds>,
) {
  return a.min.every(
    (v, i) => v < b.max[i] - 1e-6 && a.max[i] > b.min[i] + 1e-6,
  );
}

type Box = ReturnType<typeof blockBounds>;
const contactTolerance = 1e-7;

function touchesBlock(a: Block, b: Block, aBox: Box, bBox: Box) {
  if (
    aBox.min.some(
      (v, i) =>
        v > bBox.max[i] + contactTolerance ||
        aBox.max[i] < bBox.min[i] - contactTolerance,
    )
  )
    return false;
  if (isGridPose(a) && isGridPose(b)) {
    const distance = a.position.reduce(
      (sum, v, i) => sum + Math.abs(v - b.position[i]),
      0,
    );
    if (distance !== 1) return false;
    if (a.type === "cube" && b.type === "cube") return true;
  }
  return sharesFace(polygons(a), polygons(b));
}

function* boxCells(box: Box, padding: number) {
  const min = box.min.map((v) => Math.floor(v - padding));
  const max = box.max.map((v) => Math.floor(v + padding));
  for (let x = min[0]; x <= max[0]; x++)
    for (let y = min[1]; y <= max[1]; y++)
      for (let z = min[2]; z <= max[2]; z++) yield key([x, y, z]);
}

export function validModuleConstruction(blocks: Blocks) {
  const bodies = [...blocks.values()].filter((b) => isGridModule(b.type));
  if (!bodies.length) return true;
  const bodyBounds = bodies.map((body) => blockBounds(body));
  const squares = bodies.flatMap(moduleSquares);
  const remaining = new Set<Block>();
  const connected: Block[] = [];
  const boxes = new Map<Block, Box>();
  const cells = new Map<string, Block[]>();
  for (const block of blocks.values()) {
    if (isModule(block.type)) continue;
    const box = blockBounds(block);
    if (bodyBounds.some((body) => overlapping(box, body))) return false;
    boxes.set(block, box);
    if (fitsModuleSquare(block, squares)) {
      connected.push(block);
    } else {
      remaining.add(block);
      for (const cell of boxCells(box, -contactTolerance)) {
        const candidates = cells.get(cell) ?? [];
        candidates.push(block);
        cells.set(cell, candidates);
      }
    }
  }
  for (let i = 0; i < connected.length && remaining.size; i++) {
    const block = connected[i];
    const box = boxes.get(block)!;
    for (const cell of boxCells(box, contactTolerance)) {
      for (const neighbor of cells.get(cell) ?? []) {
        if (
          remaining.has(neighbor) &&
          touchesBlock(block, neighbor, box, boxes.get(neighbor)!)
        ) {
          remaining.delete(neighbor);
          connected.push(neighbor);
        }
      }
    }
  }
  return remaining.size === 0;
}

export function canRemove(blocks: Blocks, cell: Cell) {
  const block = blocks.get(key(cell));
  if (!block) return false;
  if (
    block.type === "traction" ||
    ![...blocks.values()].some((b) => isGridModule(b.type))
  )
    return true;
  const updated = new Map(blocks);
  updated.delete(key(cell));
  return validModuleConstruction(updated);
}

export function canPlace(
  blocks: Blocks,
  cell: Cell,
  type: Shape,
  rotation = 0,
  ignore?: string,
  pose: Pose = {},
  validateAttachments = true,
) {
  if (!validPose(pose)) return false;
  if (!validCell(cell) || (blocks.has(key(cell)) && key(cell) !== ignore))
    return false;
  const candidate = makeBlock(cell, type, DEFAULT_COLOR, rotation, pose);
  if (isGridModule(type) && !isGridPose(pose)) return false;
  if (isModule(type)) {
    const modules = [...blocks].filter(
      ([k, b]) => isModule(b.type) && k !== ignore,
    );
    if (modules.length >= MODULE_LIMIT) return false;
    const box = blockBounds(candidate, type === "traction");
    if (box.min[1] < -1e-6) return false;
    if (
      modules.some(([, b]) => {
        const other = blockBounds(b, b.type === "traction");
        return overlapping(box, other);
      })
    )
      return false;
  }
  if (!isModule(type) && blockBounds(candidate).min[1] < -1e-6) return false;
  const bodies = validateAttachments
    ? [...blocks.values()].filter((b) => isGridModule(b.type))
    : [];
  if (
    validateAttachments &&
    (isGridModule(type) || (ignore && !isModule(type) && bodies.length))
  ) {
    const updated = new Map(blocks);
    if (ignore) updated.delete(ignore);
    updated.set(key(cell), candidate);
    if (!validModuleConstruction(updated)) return false;
  } else if (!isModule(type) && bodies.length) {
    const box = blockBounds(candidate);
    if (bodies.some((body) => overlapping(box, blockBounds(body))))
      return false;
    if (
      !fitsModuleSquare(candidate, bodies.flatMap(moduleSquares)) &&
      ![...blocks.values()].some(
        (b) =>
          !isModule(b.type) && touchesBlock(candidate, b, box, blockBounds(b)),
      )
    )
      return false;
  }
  return !!ignore || blocks.size < LIMIT;
}
export class History {
  blocks: Blocks;
  past: Edit[] = [];
  future: Edit[] = [];
  constructor(blocks: Blocks = new Map()) {
    this.blocks = new Map(blocks);
  }
  edit(
    cell: Cell,
    adding: boolean,
    type: Shape = "cube",
    color = DEFAULT_COLOR,
    rotation = 0,
    pose: Pose = {},
  ) {
    if (
      !validCell(cell) ||
      this.blocks.has(key(cell)) === adding ||
      (adding && this.blocks.size >= LIMIT)
    )
      return false;
    if (adding && !canPlace(this.blocks, cell, type, rotation, undefined, pose))
      return false;
    if (!adding && !canRemove(this.blocks, cell)) return false;
    const change = {
      cell,
      before: this.blocks.get(key(cell)),
      after: adding ? makeBlock(cell, type, color, rotation, pose) : undefined,
    };
    const edit = { changes: [change] };
    this.apply(edit);
    this.past.push(edit);
    this.future = [];
    return true;
  }
  paint(cell: Cell, color: string) {
    const before = this.blocks.get(key(cell));
    if (!before || before.color === color || !/^#[0-9a-f]{6}$/i.test(color))
      return false;
    const edit = { changes: [{ cell, before, after: { ...before, color } }] };
    this.apply(edit);
    this.past.push(edit);
    this.future = [];
    return true;
  }
  assignMotor(cell: Cell, motor?: MotorAssignment) {
    const before = this.blocks.get(key(cell));
    if (!before || !isWheelModule(before.type)) return false;
    if (
      before.motor?.channel === motor?.channel &&
      before.motor?.side === motor?.side &&
      before.motor?.diameterCm === motor?.diameterCm
    )
      return false;
    if (
      motor &&
      [...this.blocks.values()].some(
        (block) => block !== before && block.motor?.channel === motor.channel,
      )
    )
      return false;
    const after = { ...before };
    if (motor) after.motor = motor;
    else delete after.motor;
    const edit = { changes: [{ cell, before, after }] };
    this.apply(edit);
    this.past.push(edit);
    this.future = [];
    return true;
  }
  move(from: Cell, to: Cell, rotation: number, pose?: Pose) {
    const before = this.blocks.get(key(from));
    const nextPose = pose ?? { up: before?.up, offset: before?.offset };
    if (
      !before ||
      !canPlace(this.blocks, to, before.type, rotation, key(from), nextPose)
    )
      return false;
    if (
      key(from) === key(to) &&
      before.rotation === rotation &&
      JSON.stringify([before.up, before.offset]) ===
        JSON.stringify([nextPose.up, nextPose.offset])
    )
      return false;
    const after = {
      ...before,
      position: to,
      rotation,
      up: nextPose.up,
      offset: nextPose.offset,
    };
    const changes: Change[] =
      key(from) === key(to)
        ? [{ cell: from, before, after }]
        : [
            { cell: from, before },
            { cell: to, after },
          ];
    const edit = { changes };
    this.apply(edit);
    this.past.push(edit);
    this.future = [];
    return true;
  }
  private apply(e: Edit) {
    this.blocks = new Map(this.blocks);
    for (const change of e.changes) {
      if (change.after) this.blocks.set(key(change.cell), change.after);
      else this.blocks.delete(key(change.cell));
    }
  }
  undo() {
    const e = this.past.pop();
    if (e) {
      this.apply({
        changes: e.changes.map((c) => ({ ...c, after: c.before })),
      });
      this.future.push(e);
    }
  }
  redo() {
    const e = this.future.pop();
    if (e) {
      this.apply(e);
      this.past.push(e);
    }
  }
}
