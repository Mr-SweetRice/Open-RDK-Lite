import Module, { type Manifold } from "manifold-3d";
import wasmUrl from "manifold-3d/manifold.wasm?url";
import { type Blocks, type Cell, key } from "./model";
import { MODULES, isModule, modulePoint } from "./traction";
import { buildMesh, type MeshData } from "./mesh";
import { validate } from "./validation";
import { polygons } from "./shapes";
import { isGridPose } from "./orientation";
import { grooveProfiles } from "./printGrooves";
let engine: ReturnType<typeof Module> | undefined;
const getEngine = () =>
  (engine ??= Module(
    typeof window === "undefined" ? undefined : { locateFile: () => wasmUrl },
  ).then((w) => {
    w.setup();
    return w;
  }));
export type Report = ReturnType<typeof validate>;
export type PrintResult = { report: Report; mesh: MeshData };
const cache = new WeakMap<Blocks, Promise<PrintResult>>();
export const hasModules = (blocks: Blocks) =>
  [...blocks.values()].some((b) => isModule(b.type));
export const requiresCAD = (blocks: Blocks) =>
  hasModules(blocks) || [...blocks.values()].some((b) => !isGridPose(b));
export function printable(blocks: Blocks): Promise<PrintResult> {
  let job = cache.get(blocks);
  if (!job) {
    job = buildPrintable(blocks);
    cache.set(blocks, job);
  }
  return job;
}
async function buildPrintable(blocks: Blocks): Promise<PrintResult> {
  if (!requiresCAD(blocks)) {
    const mesh = buildMesh(blocks);
    return { mesh, report: validate(blocks, mesh) };
  }
  const wasm = await getEngine();
  const solids: Manifold[] = [];
  let union: Manifold | undefined;
  let pieces: Manifold[] = [];
  try {
    const owners = [...blocks.keys()];
    const firstID = wasm.Manifold.reserveIDs(owners.length);
    for (const [index, block] of [...blocks.values()].entries()) {
      let positions: number[] = [],
        indices: number[] = [];
      if (isModule(block.type)) {
        const body = MODULES[block.type].parts.find((p) => p.printable)!;
        indices = body.indices;
        for (let i = 0; i < body.positions.length; i += 3)
          positions.push(
            ...modulePoint(body.positions.slice(i, i + 3), block).map(
              (v) => v * 5,
            ),
          );
      } else {
        for (const face of polygons(block))
          for (let i = 1; i < face.length - 1; i++)
            for (const p of [face[0], face[i], face[i + 1]]) {
              indices.push(positions.length / 3);
              positions.push(...p.map((v) => v * 5));
            }
      }
      const input = new wasm.Mesh({
        numProp: 3,
        vertProperties: new Float32Array(positions),
        triVerts: new Uint32Array(indices),
        runOriginalID: new Uint32Array([firstID + index]),
        runIndex: new Uint32Array([0, indices.length]),
      });
      input.merge();
      const solid = new wasm.Manifold(input);
      solids.push(solid);
      if (solid.status() !== "NoError")
        throw Error("Uma geometria de entrada não é um sólido fechado.");
    }
    union = wasm.Manifold.union(solids);
    if (union.status() !== "NoError")
      throw Error("Não foi possível unir o corpo à construção.");
    pieces = union.decompose();
    const components = pieces.filter((p) => p.volume() > 1e-6).length;
    const base = union.boundingBox().min[1];
    const welded = readMesh(
      union,
      ([x, y, z]) => [x, -z, y - base],
      (id) => owners[id - firstID] ?? "",
    );
    // Independent validation on welded output catches geometric edge/point contacts,
    // which a topological boolean kernel can represent with duplicated vertices.
    const topology = validate(new Map(), welded, {
      skipComponents: true,
      expectedVolume: union.volume(),
    });
    const problems = [...topology.problems];
    if (components !== 1)
      problems.unshift(
        `${components} partes separadas. Conecte as faces das peças para formar um sólido.`,
      );
    return {
      mesh: welded,
      report: {
        ...topology,
        ok: problems.length === 0,
        problems,
        components,
        marked: problems.length ? new Set(blocks.keys()) : new Set(),
      },
    };
  } finally {
    pieces.forEach((p) => p.delete());
    union?.delete();
    solids.forEach((s) => s.delete());
  }
}
function readMesh(
  solid: Manifold,
  transform: (p: Cell) => Cell = (p) => p,
  owner: (id: number) => string = () => "",
): MeshData {
  const out = solid.getMesh();
  const mesh: MeshData = { vertices: [], triangles: [], owners: [] };
  for (let i = 0; i < out.vertProperties.length; i += out.numProp)
    mesh.vertices.push(
      transform([
        out.vertProperties[i],
        out.vertProperties[i + 1],
        out.vertProperties[i + 2],
      ]),
    );
  for (let run = 0; run < out.runOriginalID.length; run++)
    for (let i = out.runIndex[run]; i < out.runIndex[run + 1]; i += 3) {
      mesh.triangles.push([
        out.triVerts[i],
        out.triVerts[i + 1],
        out.triVerts[i + 2],
      ]);
      mesh.owners.push(owner(out.runOriginalID[run]));
    }
  return weld(mesh);
}

export async function engravePrintMesh(mesh: MeshData): Promise<MeshData> {
  const profiles = grooveProfiles(mesh);
  if (!profiles.length) return mesh;
  const wasm = await getEngine();
  // Work close to the origin to keep narrow grooves precise in the boolean kernel.
  const origin = mesh.vertices[0];
  const local = ([x, y, z]: Cell): [number, number, number] => [
    x - origin[0],
    y - origin[1],
    z - origin[2],
  ];
  const solid = new wasm.Manifold(
    new wasm.Mesh({
      numProp: 3,
      vertProperties: new Float32Array(mesh.vertices.flatMap(local)),
      triVerts: new Uint32Array(mesh.triangles.flat()),
    }),
  );
  const cutters: Manifold[] = [];
  let cut: Manifold | undefined;
  let engraved: Manifold | undefined;
  let components: Manifold[] = [];
  try {
    for (const profile of profiles)
      cutters.push(wasm.Manifold.hull(profile.map(local)));
    cut = wasm.Manifold.difference([solid, ...cutters]);
    engraved = cut.setTolerance(0.001);
    if (engraved.status() !== "NoError" || engraved.isEmpty())
      throw Error("Não foi possível gerar os chanfros do STL.");
    components = engraved.decompose();
    const result = readMesh(engraved, ([x, y, z]) => [
      x + origin[0],
      y + origin[1],
      z + origin[2],
    ]);
    const report = validate(new Map(), result, {
      skipComponents: true,
      expectedVolume: engraved.volume(),
    });
    if (
      !report.ok ||
      engraved.genus() !== solid.genus() ||
      components.filter((part) => part.volume() > 0).length !== 1
    )
      throw Error(
        "Os chanfros comprometeram a geometria do STL. " +
          report.problems.join(" "),
      );
    return result;
  } finally {
    components.forEach((part) => part.delete());
    engraved?.delete();
    cut?.delete();
    cutters.forEach((cutter) => cutter.delete());
    solid.delete();
  }
}

export function weld(mesh: MeshData): MeshData {
  const vertices: Cell[] = [],
    ids = new Map<string, number>();
  const map = mesh.vertices.map((p) => {
    const k = p.map((v) => Math.round(v * 1e5)).join(",");
    let id = ids.get(k);
    if (id === undefined) {
      id = vertices.length;
      ids.set(k, id);
      vertices.push(p);
    }
    return id;
  });
  return {
    ...mesh,
    vertices,
    triangles: mesh.triangles.map(
      (t) => t.map((i) => map[i]) as [number, number, number],
    ),
  };
}
