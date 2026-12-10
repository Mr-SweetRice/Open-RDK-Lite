import {
  type Blocks,
  type Cell,
  add,
  bounds,
  directions,
  key,
  SIZE,
} from "./model";
import { buildPolyMesh } from "./polyMesh";
export type MeshData = {
  vertices: Cell[];
  triangles: [number, number, number][];
  owners: string[];
  contacts?: Map<string, Set<string>>;
};
// Counter-clockwise corners viewed from outside the material, in editor coordinates.
const corners: Cell[][] = [
  [
    [1, 0, 0],
    [1, 1, 0],
    [1, 1, 1],
    [1, 0, 1],
  ],
  [
    [0, 0, 1],
    [0, 1, 1],
    [0, 1, 0],
    [0, 0, 0],
  ],
  [
    [0, 1, 1],
    [1, 1, 1],
    [1, 1, 0],
    [0, 1, 0],
  ],
  [
    [0, 0, 0],
    [1, 0, 0],
    [1, 0, 1],
    [0, 0, 1],
  ],
  [
    [1, 0, 1],
    [1, 1, 1],
    [0, 1, 1],
    [0, 0, 1],
  ],
  [
    [0, 0, 0],
    [0, 1, 0],
    [1, 1, 0],
    [1, 0, 0],
  ],
];
export function buildMesh(blocks: Blocks): MeshData {
  if ([...blocks.values()].some((b) => b.type !== "cube"))
    return buildPolyMesh(blocks);
  const mesh: MeshData = { vertices: [], triangles: [], owners: [] };
  const ids = new Map<string, number>();
  const base = bounds(blocks).min[1];
  const vertex = (c: Cell) => {
    const k = key(c);
    let id = ids.get(k);
    if (id === undefined) {
      id = ids.size;
      ids.set(k, id);
      mesh.vertices.push([c[0] * SIZE, -c[2] * SIZE, (c[1] - base) * SIZE]);
    }
    return id;
  };
  for (const [owner, block] of blocks)
    directions.forEach((d, i) => {
      const c = block.position;
      if (blocks.has(key(add(c, d)))) return;
      const v = corners[i].map((p) => vertex(add(c, p)));
      mesh.triangles.push([v[0], v[1], v[2]], [v[0], v[2], v[3]]);
      mesh.owners.push(owner, owner);
    });
  return mesh;
}
export function normal(a: Cell, b: Cell, c: Cell): Cell {
  const u = b.map((v, i) => v - a[i]),
    v = c.map((n, i) => n - a[i]);
  return [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
}
export function volume(mesh: MeshData) {
  return mesh.triangles.reduce((s, t) => {
    const [a, b, c] = t.map((i) => mesh.vertices[i]);
    const n = normal([0, 0, 0], b, c);
    return s + (a[0] * n[0] + a[1] * n[1] + a[2] * n[2]) / 6;
  }, 0);
}
