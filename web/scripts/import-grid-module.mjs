import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import loadStep from "occt-import-js";
import loadManifold from "manifold-3d";
import { MeshoptSimplifier } from "meshoptimizer";

const file = process.argv[2];
if (!file)
  throw Error("Informe o arquivo Motor32mmencoder.step ou Controlador.step.");
const controller = /^Controlador\.step$/i.test(basename(file));
const source = await readFile(file);
const occt = await loadStep();
const result = occt.ReadStepFile(source, {
  linearUnit: "millimeter",
  linearDeflectionType: "absolute_value",
  linearDeflection: controller ? 0.1 : 0.03,
  angularDeflection: controller ? 0.5 : 0.2,
});
if (!result.success) throw Error("Não foi possível abrir o STEP.");
const assembly = result.root.children.find((node) =>
  (controller ? /^Controlador\b/ : /^Motor32mmencoder\b/).test(node.name),
);
const printableName = controller ? "Corpo6" : "Corpo1";
const bodies =
  assembly?.children.filter(
    (node) => node.name === (controller ? "COMPOUND" : "SOLID"),
  ) ?? [];
// The controller root representation lists Corpo1, Corpo4 and Corpo6 in this order.
if (bodies.length !== 1 || bodies[0].meshes.length !== (controller ? 3 : 1))
  throw Error(`${printableName} do conjunto principal não foi identificado.`);
const printableIndex = bodies[0].meshes.at(-1);
const imported = result.meshes[printableIndex];
const round = (value) => Math.round(value * 1e6) / 1e6;
function editorPositions(
  {
    attributes: {
      position: { array },
    },
  },
  precision = round,
) {
  const positions = [];
  for (let i = 0; i < array.length; i += 3) {
    const [x, y, z] = array.slice(i, i + 3);
    const point = controller
      ? [x + 11.4, 23.5 - z, y + 44.3]
      : [y + 7.5, z + 7.5, x + 14.2];
    positions.push(...point.map(precision));
  }
  return positions;
}
const positions = editorPositions(imported);

const wasm = await loadManifold();
wasm.setup();
const mesh = new wasm.Mesh({
  numProp: 3,
  vertProperties: new Float32Array(positions),
  triVerts: new Uint32Array(imported.index.array),
});
mesh.merge();
const body = new wasm.Manifold(mesh);
if (body.status() !== "NoError" || body.volume() <= 0)
  throw Error(`${printableName} precisa ser um sólido fechado.`);
const box = body.boundingBox();
const bodyBounds = { min: box.min.map(round), max: box.max.map(round) };
const expectedSize = controller ? "100,25,60" : "15,15,25";
if (
  bodyBounds.min.some((v) => v !== 0) ||
  bodyBounds.max.join() !== expectedSize
)
  throw Error(`As medidas de ${printableName} divergem de ${expectedSize} mm.`);
const clean = body.getMesh();
const vertices = Array.from(clean.vertProperties);
const indices = Array.from(clean.triVerts);

function clippedArea(triangle, u, v) {
  let polygon = triangle;
  for (const [axis, edge, sign] of [
    [0, u, 1],
    [0, u + 5, -1],
    [1, v, 1],
    [1, v + 5, -1],
  ]) {
    polygon = polygon.flatMap((point, i, ring) => {
      const prior = ring[(i + ring.length - 1) % ring.length];
      const inside = sign * (point[axis] - edge) >= 0;
      const priorInside = sign * (prior[axis] - edge) >= 0;
      if (inside === priorInside) return inside ? [point] : [];
      const fraction = (edge - prior[axis]) / (point[axis] - prior[axis]);
      const crossing = prior.map(
        (value, j) => value + fraction * (point[j] - value),
      );
      return inside ? [crossing, point] : [crossing];
    });
  }
  return (
    Math.abs(
      polygon.reduce((sum, point, i) => {
        const next = polygon[(i + 1) % polygon.length];
        return sum + point[0] * next[1] - point[1] * next[0];
      }, 0),
    ) / 2
  );
}

const triangles = [];
for (let i = 0; i < indices.length; i += 3)
  triangles.push(
    indices.slice(i, i + 3).map((id) => vertices.slice(id * 3, id * 3 + 3)),
  );
const grid = [];
for (const axis of controller ? [0, 2] : [0, 1, 2]) {
  const [u, v] = [0, 1, 2].filter((i) => i !== axis);
  for (const sign of [-1, 1]) {
    const plane = sign < 0 ? 0 : bodyBounds.max[axis];
    const planar = triangles
      .filter((tri) => tri.every((p) => Math.abs(p[axis] - plane) < 1e-5))
      .map((tri) => tri.map((p) => [p[u], p[v]]));
    for (let a = 0; a < bodyBounds.max[u]; a += 5) {
      for (let b = 0; b < bodyBounds.max[v]; b += 5) {
        const area = planar.reduce(
          (sum, tri) => sum + clippedArea(tri, a, b),
          0,
        );
        if (Math.abs(area - 25) > 1e-5) continue;
        const corners = [
          [a, b],
          [a + 5, b],
          [a + 5, b + 5],
          [a, b + 5],
        ].map(([x, y]) =>
          [0, 1, 2].map((i) => (i === axis ? plane : i === u ? x : y)),
        );
        grid.push({
          normal: [0, 1, 2].map((i) => (i === axis ? sign : 0)),
          corners,
        });
      }
    }
  }
}
if (!grid.length) throw Error("Nenhum encaixe de 5 × 5 mm foi encontrado.");

await MeshoptSimplifier.ready;
const visualParts = new Map();
const visualBounds = { min: [...bodyBounds.min], max: [...bodyBounds.max] };
const displayPrecision = (v) => Math.round(v * 1000) / 1000;
function appendVisualPart(index, name) {
  const sourceMesh = result.meshes[index];
  const input = editorPositions(sourceMesh, displayPrecision);
  const color = controller
    ? [16, 17, 20]
    : (
        sourceMesh.color ??
        sourceMesh.brep_faces?.find((face) => face.color)?.color ??
        (name.includes("Roda") ? [0.22, 0.23, 0.25] : [0.68, 0.7, 0.72])
      ).map((value) => Math.round(value * 255));
  const materialKey = `${name}:${color.join(",")}`;
  let part = visualParts.get(materialKey);
  if (!part) {
    part = { name, printable: false, color, positions: [], indices: [] };
    visualParts.set(materialKey, part);
  }
  const offset = part.positions.length / 3;
  const ids = new Map();
  const welded = [];
  const remap = [];
  for (let i = 0; i < input.length; i += 3) {
    const point = input.slice(i, i + 3);
    point.forEach((v, axis) => {
      visualBounds.min[axis] = Math.min(v, visualBounds.min[axis]);
      visualBounds.max[axis] = Math.max(v, visualBounds.max[axis]);
    });
    const key = point.join(",");
    let id = ids.get(key);
    if (id === undefined) {
      id = welded.length / 3;
      ids.set(key, id);
      welded.push(...point);
    }
    remap.push(id);
  }
  const triangles = [];
  const sourceIndices = sourceMesh.index.array;
  for (let i = 0; i < sourceIndices.length; i += 3) {
    const [a, b, c] = sourceIndices
      .slice(i, i + 3)
      .map((original) => remap[original]);
    if (a !== b && b !== c && c !== a) triangles.push(a, b, c);
  }
  let selected = new Uint32Array(triangles);
  if (selected.length > 3600) {
    [selected] = MeshoptSimplifier.simplify(
      selected,
      new Float32Array(welded),
      3,
      3600,
      0.08,
      ["ErrorAbsolute"],
    );
  }
  const [used, count] = MeshoptSimplifier.compactMesh(selected);
  const compact = new Array(count * 3);
  for (let i = 0; i < used.length; i++) {
    const end = used[i] * 3;
    if (end < compact.length)
      for (let j = 0; j < 3; j++) compact[end + j] = welded[i * 3 + j];
  }
  for (const value of compact) part.positions.push(value);
  for (const id of selected) part.indices.push(offset + id);
}
function visitVisuals(node, group = node.name) {
  for (const index of node.meshes) {
    if (index !== printableIndex)
      appendVisualPart(
        index,
        controller ? "Componentes do controlador" : group,
      );
  }
  for (const child of node.children) visitVisuals(child, group || child.name);
}
for (const component of assembly.children) visitVisuals(component);

const asset = {
  id: controller ? "controlador-corpo6-v1" : "motor32-corpo1-v1",
  label: controller ? "Controlador" : "Motor 32 mm com encoder",
  sourceSha256: createHash("sha256").update(source).digest("hex"),
  bodyVolume: body.volume(),
  bodyBounds,
  bounds: visualBounds,
  parts: [
    {
      name: printableName,
      printable: true,
      color: [190, 199, 194],
      positions: vertices,
      indices,
    },
    ...visualParts.values(),
  ],
  grid,
};
body.delete();
await writeFile(
  `src/modeling/assets/${controller ? "controlador-corpo6" : "motor32-corpo1"}.json`,
  JSON.stringify(asset),
);
console.log(
  `${grid.length} encaixes completos, ${visualParts.size} malhas visuais. Volume de ${printableName}: ${asset.bodyVolume.toFixed(2)} mm³.`,
);
