import type { Cell } from "./model";
import { normal, type MeshData } from "./mesh";

type Seam = { start: number; end: number; outward: Cell };
const subtract = (a: Cell, b: Cell): Cell => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const dot = (a: Cell, b: Cell) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = ([x, y, z]: Cell): Cell => {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
};
const parallel = (a: Cell, b: Cell) => dot(a, b) > 1 - 1e-8;

// Use the shared edges of the finished surface, so buried contacts cannot
// create grooves. A closed cavity is a shell with inward winding.
function surfaceSeams(mesh: MeshData) {
  const edges = new Map<string, number>();
  const neighbors: number[][] = mesh.triangles.map(() => []);
  const normals = mesh.triangles.map(([a, b, c]) =>
    unit(normal(mesh.vertices[a], mesh.vertices[b], mesh.vertices[c])),
  );
  const candidates: (Seam & { face: number })[] = [];
  mesh.triangles.forEach((triangle, face) => {
    triangle.forEach((a, i) => {
      const b = triangle[(i + 1) % 3];
      const id = a < b ? `${a},${b}` : `${b},${a}`;
      const other = edges.get(id);
      if (other === undefined) {
        edges.set(id, face);
        return;
      }
      neighbors[face].push(other);
      neighbors[other].push(face);
      if (
        mesh.owners[face] &&
        mesh.owners[other] &&
        mesh.owners[face] !== mesh.owners[other] &&
        parallel(normals[face], normals[other])
      )
        candidates.push({ start: a, end: b, outward: normals[face], face });
    });
  });
  if (!candidates.length) return { seams: [], normalsAtVertex: [] };
  const exterior = new Uint8Array(mesh.triangles.length);
  const visited = new Uint8Array(mesh.triangles.length);
  for (let face = 0; face < mesh.triangles.length; face++) {
    if (visited[face]) continue;
    const shell = [face];
    visited[face] = 1;
    const origin = mesh.vertices[mesh.triangles[face][0]];
    let signedVolume = 0;
    for (const member of shell) {
      const [a, b, c] = mesh.triangles[member].map((i) => mesh.vertices[i]);
      signedVolume += dot(subtract(a, origin), normal(origin, b, c));
      for (const next of neighbors[member]) {
        if (visited[next]) continue;
        visited[next] = 1;
        shell.push(next);
      }
    }
    if (signedVolume > 0)
      shell.forEach((member) => {
        exterior[member] = 1;
      });
  }
  const normalsAtVertex: Cell[][] = mesh.vertices.map(() => []);
  mesh.triangles.forEach((triangle, face) => {
    if (exterior[face])
      for (const vertex of triangle)
        normalsAtVertex[vertex].push(normals[face]);
  });
  return {
    seams: candidates.filter(({ face }) => exterior[face]),
    normalsAtVertex,
  };
}

// Merge straight runs before cutting, including across grid intersections.
export function grooveProfiles(mesh: MeshData): Cell[][] {
  if (new Set(mesh.owners).size < 2) return [];
  const { seams, normalsAtVertex } = surfaceSeams(mesh);
  const atVertex = new Map<number, Seam[]>();
  for (const seam of seams) {
    for (const vertex of [seam.start, seam.end]) {
      const list = atVertex.get(vertex) ?? [];
      list.push(seam);
      atVertex.set(vertex, list);
    }
  }
  const used = new Set<Seam>();
  const profiles: Cell[][] = [];
  for (const seam of seams) {
    if (used.has(seam)) continue;
    used.add(seam);
    const { outward } = seam;
    const direction = unit(
      subtract(mesh.vertices[seam.end], mesh.vertices[seam.start]),
    );
    const extend = (vertex: number, sign: number) => {
      let end = vertex;
      while (true) {
        const next = atVertex.get(end)!.find((candidate) => {
          if (used.has(candidate) || !parallel(outward, candidate.outward))
            return false;
          const far = candidate.start === end ? candidate.end : candidate.start;
          return (
            dot(
              direction,
              unit(subtract(mesh.vertices[far], mesh.vertices[end])),
            ) *
              sign >
            1 - 1e-8
          );
        });
        if (!next) return end;
        used.add(next);
        end = next.start === end ? next.end : next.start;
      }
    };
    const start = extend(seam.start, -1);
    const end = extend(seam.end, 1);
    const a = mesh.vertices[start];
    const b = mesh.vertices[end];
    const length = Math.hypot(...subtract(b, a));
    // Tiny segments from tessellated CAD faces cannot carry a printable groove.
    if (length < 0.1) continue;
    // Slightly stagger depths so crossing cutters do not meet at coincident tips.
    const axis = direction
      .map(Math.abs)
      .indexOf(Math.max(...direction.map(Math.abs)));
    const depth = Math.min([0.23, 0.25, 0.24][axis], length / 8);
    const halfWidth = depth * 1.2;
    const ramp = depth * 2;
    // Leave material where the seam meets an angled face. Otherwise cuts on
    // opposite sides of a crease can meet below the surface and form a tunnel.
    const setback = (vertex: number) =>
      normalsAtVertex[vertex].some((n) => {
        const alignment = dot(n, outward);
        return Math.abs(alignment) > 1e-8 && !parallel(n, outward);
      })
        ? depth * 1.5
        : 0;
    const insetA = setback(start);
    const insetB = setback(end);
    const across = unit(normal([0, 0, 0], direction, outward));
    const point = (
      base: Cell,
      along: number,
      side: number,
      height: number,
    ): Cell => [
      base[0] + along * direction[0] + side * across[0] + height * outward[0],
      base[1] + along * direction[1] + side * across[1] + height * outward[1],
      base[2] + along * direction[2] + side * across[2] + height * outward[2],
    ];
    // A V cutter extends above the surface and tapers at both ends.
    profiles.push([
      point(a, insetA, 0, depth / 4),
      point(b, -insetB, 0, depth / 4),
      ...(
        [
          [a, insetA + ramp],
          [b, -insetB - ramp],
        ] as const
      ).flatMap(([base, offset]) => [
        point(base, offset, 0, -depth),
        point(base, offset, -2 * halfWidth, depth),
        point(base, offset, 2 * halfWidth, depth),
      ]),
    ]);
  }
  return profiles;
}
