import { Quaternion, Vector3 } from "three";
import type { Block, Cell } from "./model";
export type Pose = { up?: Cell; offset?: Cell };
const UP: Cell = [0, 1, 0];
export function quaternion(rotation: number, pose: Pose = {}): Quaternion {
  return new Quaternion()
    .setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(...(pose.up ?? UP)))
    .multiply(
      new Quaternion().setFromAxisAngle(
        new Vector3(0, 1, 0),
        (rotation * Math.PI) / 2,
      ),
    );
}
const tidy = (v: number) =>
  Math.abs(v - Math.round(v)) < 1e-9 ? Math.round(v) || 0 : v;
export function orientVector(v: Cell, rotation: number, pose: Pose = {}): Cell {
  return new Vector3(...v)
    .applyQuaternion(quaternion(rotation, pose))
    .toArray()
    .map(tidy) as unknown as Cell;
}
export function transformPoint(p: Cell, block: Block): Cell {
  const v = orientVector(
    p.map((n) => n - 0.5) as unknown as Cell,
    block.rotation,
    block,
  );
  return v.map((n, i) =>
    tidy(n + 0.5 + block.position[i] + (block.offset?.[i] ?? 0)),
  ) as unknown as Cell;
}
export function isGridPose(pose: Pose): boolean {
  const n = pose.up ?? UP;
  return (
    n.every((v) => v === 0 || Math.abs(v) === 1) &&
    n.filter((v) => v !== 0).length === 1 &&
    (!pose.offset || pose.offset.every((v) => v === 0))
  );
}
export function validPose(pose: Pose): boolean {
  return (
    (pose.up === undefined ||
      (Array.isArray(pose.up) &&
        pose.up.length === 3 &&
        pose.up.every(Number.isFinite) &&
        Math.abs(Math.hypot(...pose.up) - 1) < 1e-6)) &&
    (pose.offset === undefined ||
      (Array.isArray(pose.offset) &&
        pose.offset.length === 3 &&
        pose.offset.every((v) => Number.isFinite(v) && Math.abs(v) <= 100)))
  );
}
// Local +Y points away from the supporting face; local -Y (base) faces it.
export function surfacePose(
  normal: Cell,
  cell: Cell,
  faceCenter: Cell,
  shape: Block["type"],
  rotation: number,
  snap: boolean,
): Pose {
  const n = new Vector3(...normal)
    .normalize()
    .toArray()
    .map(tidy) as unknown as Cell;
  const pose: Pose = n[1] === 1 ? {} : { up: n };
  if (snap && shape !== "traction") return pose;
  const base: Cell =
    shape === "traction" || shape === "motor32" ? [1.5, 0, 2.5] : [0.5, 0, 0.5];
  const rotated = orientVector(
    base.map((v) => v - 0.5) as unknown as Cell,
    rotation,
    pose,
  );
  const offset = faceCenter.map((v, i) =>
    tidy(v - rotated[i] - cell[i] - 0.5),
  ) as unknown as Cell;
  if (offset.some((v) => Math.abs(v) > 1e-9)) pose.offset = offset;
  return pose;
}
