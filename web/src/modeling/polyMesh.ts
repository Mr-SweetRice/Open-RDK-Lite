import { type Blocks, type Cell, SIZE, key, bounds } from "./model";
import { polygons } from "./shapes";
import { normal, type MeshData } from "./mesh";
const EPS = 1e-8;
const rounded = (p: Cell): Cell =>
  p.map((v) => Math.round(v * 1e8) / 1e8) as unknown as Cell;
const area = (p: Cell[], axis: number) => {
  const a = (axis + 1) % 3,
    b = (axis + 2) % 3;
  return (
    p.reduce((sum, v, i) => {
      const w = p[(i + 1) % p.length];
      return sum + v[a] * w[b] - w[a] * v[b];
    }, 0) / 2
  );
};
function clip(
  poly: Cell[],
  a: Cell,
  b: Cell,
  axis: number,
  sign: number,
  inside: boolean,
) {
  const u = (axis + 1) % 3,
    v = (axis + 2) % 3;
  const side = (p: Cell) =>
    ((b[u] - a[u]) * (p[v] - a[v]) - (b[v] - a[v]) * (p[u] - a[u])) * sign;
  const result: Cell[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i],
      q = poly[(i + 1) % poly.length],
      dp = side(p),
      dq = side(q);
    const ip = inside ? dp >= -EPS : dp <= EPS,
      iq = inside ? dq >= -EPS : dq <= EPS;
    if (ip) result.push(p);
    if (ip !== iq) {
      const t = dp / (dp - dq);
      result.push(
        rounded(p.map((n, j) => n + (q[j] - n) * t) as unknown as Cell),
      );
    }
  }
  return result.filter(
    (p, i) => key(p) !== key(result[(i + result.length - 1) % result.length]),
  );
}
function subtract(subject: Cell[], cover: Cell[], axis: number) {
  let remaining = subject;
  const output: Cell[][] = [];
  const sign = Math.sign(area(cover, axis));
  for (let i = 0; i < cover.length && remaining.length >= 3; i++) {
    const a = cover[i],
      b = cover[(i + 1) % cover.length];
    const outside = clip(remaining, a, b, axis, sign, false);
    if (outside.length >= 3 && Math.abs(area(outside, axis)) > EPS)
      output.push(outside);
    remaining = clip(remaining, a, b, axis, sign, true);
  }
  return {
    output,
    contact: remaining.length >= 3 && Math.abs(area(remaining, axis)) > EPS,
  };
}
export function sharesFace(a: Cell[][], b: Cell[][]) {
  return a.some((face) => {
    const n = normal(face[0], face[1], face[2]);
    const scale = Math.hypot(...n);
    const dominant = n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs)));
    return b.some((other) => {
      const m = normal(other[0], other[1], other[2]);
      const facing = n.reduce((sum, value, i) => sum + value * m[i], 0);
      const parallel = Math.abs(facing / (scale * Math.hypot(...m)) + 1) < EPS;
      if (
        !parallel ||
        !other.every(
          (p) =>
            Math.abs(
              n.reduce((sum, value, i) => sum + value * (p[i] - face[0][i]), 0),
            ) <
            EPS * scale,
        )
      )
        return false;
      return subtract(face, other, dominant).contact;
    });
  });
}
export function buildPolyMesh(blocks: Blocks): MeshData {
  const faces = new Map([...blocks].map(([k, b]) => [k, polygons(b)]));
  const exposed: { polygon: Cell[]; owner: string }[] = [];
  const contacts = new Map<string, Set<string>>();
  for (const [owner, block] of blocks)
    for (const face of faces.get(owner)!) {
      let pieces = [face];
      for (let axis = 0; axis < 3; axis++) {
        if (!face.every((p) => Math.abs(p[axis] - face[0][axis]) < EPS))
          continue;
        const relative = face[0][axis] - block.position[axis];
        if (relative !== 0 && relative !== 1) continue;
        const n = [...block.position];
        n[axis] += relative === 0 ? -1 : 1;
        const neighbor = key(n as unknown as Cell);
        for (const other of faces.get(neighbor) ?? []) {
          if (!other.every((p) => Math.abs(p[axis] - face[0][axis]) < EPS))
            continue;
          const next: Cell[][] = [];
          for (const piece of pieces) {
            const result = subtract(piece, other, axis);
            next.push(...result.output);
            if (result.contact) {
              const set = contacts.get(owner) ?? new Set();
              set.add(neighbor);
              contacts.set(owner, set);
            }
          }
          pieces = next;
        }
      }
      for (const polygon of pieces) exposed.push({ polygon, owner });
    }
  // Split every polygon edge at all existing surface vertices on that edge.
  // This makes partial contacts conforming, including cube/triangle interfaces.
  const points = new Map<string, Cell>();
  for (const f of exposed)
    for (const p of f.polygon) points.set(key(rounded(p)), rounded(p));
  const buckets = new Map<string, Cell[]>();
  for (const p of points.values()) {
    const k = key(p.map(Math.floor) as unknown as Cell);
    const list = buckets.get(k) ?? [];
    list.push(p);
    buckets.set(k, list);
  }
  const mesh: MeshData = { vertices: [], triangles: [], owners: [], contacts };
  const ids = new Map<string, number>();
  const base = bounds(blocks).min[1];
  const vertex = (p: Cell) => {
    p = rounded(p);
    const k = key(p);
    let id = ids.get(k);
    if (id === undefined) {
      id = ids.size;
      ids.set(k, id);
      mesh.vertices.push([p[0] * SIZE, -p[2] * SIZE, (p[1] - base) * SIZE]);
    }
    return id;
  };
  for (const { polygon, owner } of exposed) {
    const ring: Cell[] = [];
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i],
        b = polygon[(i + 1) % polygon.length],
        d = b.map((v, j) => v - a[j]),
        len = d.reduce((s, v) => s + v * v, 0);
      if (len < EPS) continue;
      const candidates: { p: Cell; t: number }[] = [{ p: a, t: 0 }];
      for (
        let x = Math.floor(Math.min(a[0], b[0]));
        x <= Math.floor(Math.max(a[0], b[0]));
        x++
      )
        for (
          let y = Math.floor(Math.min(a[1], b[1]));
          y <= Math.floor(Math.max(a[1], b[1]));
          y++
        )
          for (
            let z = Math.floor(Math.min(a[2], b[2]));
            z <= Math.floor(Math.max(a[2], b[2]));
            z++
          )
            for (const p of buckets.get(`${x},${y},${z}`) ?? []) {
              const t = d.reduce((s, v, j) => s + v * (p[j] - a[j]), 0) / len;
              if (
                t > EPS &&
                t < 1 - EPS &&
                p.every((v, j) => Math.abs(v - a[j] - t * d[j]) < EPS)
              )
                candidates.push({ p, t });
            }
      candidates.sort((a, b) => a.t - b.t);
      ring.push(...candidates.map((c) => c.p));
    }
    const center = polygon.reduce(
      (s, p) => s.map((v, i) => v + p[i] / polygon.length) as unknown as Cell,
      [0, 0, 0] as Cell,
    );
    const ci = vertex(center);
    for (let i = 0; i < ring.length; i++) {
      mesh.triangles.push([
        ci,
        vertex(ring[i]),
        vertex(ring[(i + 1) % ring.length]),
      ]);
      mesh.owners.push(owner);
    }
  }
  return mesh;
}
