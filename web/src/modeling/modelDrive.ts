import {
  SIZE,
  type Block,
  type Blocks,
  type Cell,
  type MotorAssignment,
} from "./model";
import { orientVector } from "./orientation";
import { isWheelModule, MODULES, modulePoint } from "./traction";
import { wheelCm } from "../../shared/robotGeometry.json";

type WheelModule = "traction" | "motor32";
export type DriveWheel = {
  motor: MotorAssignment["channel"];
  side: MotorAssignment["side"];
  diameterCm: number;
};
export type ModelDrive = {
  wheels: DriveWheel[];
  track: number;
  problem: string | null;
};

const wheelSpecs = {
  traction: { part: "StickyMAX-22mm-Pneu-Loja", diameterCm: 2.2 },
  motor32: { part: "Roda_StickyMAX-32mm-V1-1 v2 v1", diameterCm: wheelCm },
} satisfies Record<WheelModule, { part: string; diameterCm: number }>;
const centers = new Map<WheelModule, Cell>();

function localCenter(type: WheelModule): Cell {
  const cached = centers.get(type);
  if (cached) return cached;
  const part = MODULES[type].parts.find(
    (p) => p.name === wheelSpecs[type].part,
  )!;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  part.positions.forEach((v, i) => {
    const axis = i % 3;
    min[axis] = Math.min(min[axis], v);
    max[axis] = Math.max(max[axis], v);
  });
  const center: Cell = [
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    (min[2] + max[2]) / 2,
  ];
  centers.set(type, center);
  return center;
}

export function modelWheels(blocks: Blocks) {
  return [...blocks].flatMap(([id, block]) => {
    if (!isWheelModule(block.type)) return [];
    return [
      {
        id,
        block,
        center: modulePoint(localCenter(block.type), block),
        diameterCm: wheelSpecs[block.type].diameterCm,
      },
    ];
  });
}

const dot = (a: Cell, b: Cell) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mean = (numbers: number[]) =>
  numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
const wheelAxis = (block: Block) =>
  orientVector([0, 0, 1], block.rotation, block);

export function modelDrive(
  modules: ReturnType<typeof modelWheels>,
): ModelDrive | null {
  if (!modules.length) return null;
  const assigned = modules.flatMap(({ block, center, diameterCm }) =>
    block.motor
      ? [
          {
            motor: block.motor.channel,
            side: block.motor.side,
            diameterCm,
            center,
            axis: wheelAxis(block),
          },
        ]
      : [],
  );
  const wheels = assigned.map(({ motor, side, diameterCm }) => ({
    motor,
    side,
    diameterCm,
  }));
  const fail = (problem: string): ModelDrive => ({ wheels, track: 0, problem });
  const left = assigned.filter(({ side }) => side === "left");
  const right = assigned.filter(({ side }) => side === "right");
  if (!left.length || !right.length)
    return fail(
      "Associe pelo menos uma roda esquerda e uma direita à odometria.",
    );

  const axis = left[0].axis;
  if (
    Math.abs(axis[1]) > 1e-6 ||
    [...left, ...right].some(
      (wheel) => Math.abs(dot(axis, wheel.axis)) < 1 - 1e-6,
    )
  )
    return fail(
      "Mantenha horizontais e paralelos os eixos das rodas de tração.",
    );

  // The separation is measured across the chassis, along the common axle
  // direction. Longitudinal offsets between front and rear wheels do not add to it.
  const leftCenters = left.map(({ center }) => dot(center, axis));
  const rightCenters = right.map(({ center }) => dot(center, axis));
  const track = (Math.abs(mean(leftCenters) - mean(rightCenters)) * SIZE) / 10;
  const gap =
    (Math.max(
      Math.min(...rightCenters) - Math.max(...leftCenters),
      Math.min(...leftCenters) - Math.max(...rightCenters),
    ) *
      SIZE) /
    10;
  if (gap < 1 || track > 200)
    return fail("Separe as rodas esquerdas e direitas entre 1 e 200 cm.");

  return { wheels, track, problem: null };
}
