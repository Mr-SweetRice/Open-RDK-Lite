import { type Blocks, add, directions, key } from "./model";
import { buildMesh, type MeshData, normal, volume } from "./mesh";
import { shapeVolume } from "./shapes";
export function validate(
  blocks: Blocks,
  mesh: MeshData = buildMesh(blocks),
  options: { skipComponents?: boolean; expectedVolume?: number } = {},
) {
  const problems: string[] = [];
  const marked = new Set<string>();
  const unseen = new Set(blocks.keys());
  const components: string[][] = [];
  while (unseen.size) {
    const queue = [unseen.values().next().value!];
    unseen.delete(queue[0]);
    for (let i = 0; i < queue.length; i++) {
      const c = blocks.get(queue[i])!;
      const neighbors = mesh.contacts
        ? [...(mesh.contacts.get(queue[i]) ?? [])]
        : directions.map((d) => key(add(c.position, d)));
      for (const k of neighbors) {
        if (unseen.delete(k)) queue.push(k);
      }
    }
    components.push(queue);
  }
  if (!blocks.size && !options.skipComponents)
    problems.push("Adicione pelo menos um cubo para exportar.");
  if (components.length > 1) {
    problems.push(
      `${components.length} partes separadas. Conecte todas por faces.`,
    );
    components
      .sort((a, b) => b.length - a.length)
      .slice(1)
      .flat()
      .forEach((k) => marked.add(k));
  }
  const edges = new Map<string, { a: number; b: number; t: number }[]>();
  const links = new Map<number, [number, number, number][]>();
  let degenerate = false;
  mesh.triangles.forEach((t, ti) => {
    const n = normal(
      ...(t.map((i) => mesh.vertices[i]) as [
        (typeof mesh.vertices)[number],
        (typeof mesh.vertices)[number],
        (typeof mesh.vertices)[number],
      ]),
    );
    if (Math.hypot(...n) < 1e-8) {
      degenerate = true;
      marked.add(mesh.owners[ti]);
    }
    for (let i = 0; i < 3; i++) {
      const a = t[i],
        b = t[(i + 1) % 3],
        k = [Math.min(a, b), Math.max(a, b)].join(",");
      const e = edges.get(k) ?? [];
      e.push({ a, b, t: ti });
      edges.set(k, e);
      const l = links.get(a) ?? [];
      l.push([b, t[(i + 2) % 3], ti]);
      links.set(a, l);
    }
  });
  let edgeBad = false,
    orientationBad = false,
    vertexBad = false;
  for (const es of edges.values()) {
    if (es.length !== 2) {
      edgeBad = true;
      es.forEach((e) => marked.add(mesh.owners[e.t]));
    } else if (es[0].a !== es[1].b) {
      orientationBad = true;
      es.forEach((e) => marked.add(mesh.owners[e.t]));
    }
  }
  // A manifold vertex has exactly one circular link, not two shells touching at a point.
  for (const ls of links.values()) {
    const graph = new Map<number, number[]>();
    for (const [a, b] of ls) {
      graph.set(a, [...(graph.get(a) ?? []), b]);
      graph.set(b, [...(graph.get(b) ?? []), a]);
    }
    const remaining = new Set(graph.keys());
    const q = [remaining.values().next().value!];
    remaining.delete(q[0]);
    for (let i = 0; i < q.length; i++)
      for (const n of graph.get(q[i]) ?? []) if (remaining.delete(n)) q.push(n);
    if (remaining.size || [...graph.values()].some((n) => n.length !== 2)) {
      vertexBad = true;
      ls.forEach((l) => marked.add(mesh.owners[l[2]]));
    }
  }
  if (edgeBad)
    problems.push(
      "Contato por aresta ou superfície aberta: a borda precisa pertencer a exatamente duas faces.",
    );
  if (vertexBad)
    problems.push(
      "Contato inválido em vértice: separe os blocos destacados ou preencha a região com conexões por faces.",
    );
  if (degenerate) problems.push("Há triângulos sem área na malha.");
  if (orientationBad) problems.push("Há faces com orientação inconsistente.");
  const expectedVolume =
    options.expectedVolume ??
    [...blocks.values()].reduce((v, b) => v + shapeVolume(b.type) * 125, 0);
  if (
    (blocks.size || options.skipComponents) &&
    Math.abs(volume(mesh) - expectedVolume) >
      Math.max(1e-4, expectedVolume * 1e-6)
  )
    problems.push(
      "O volume ou a orientação do sólido não corresponde aos blocos.",
    );
  return {
    ok: problems.length === 0,
    problems,
    marked,
    components: components.length,
    triangles: mesh.triangles.length,
  };
}
