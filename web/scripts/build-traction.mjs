import fs from "node:fs";
import crypto from "node:crypto";
import Module from "manifold-3d";
const source = fs.readFileSync("Modules/Traction N20.step");
const imported = JSON.parse(
  fs.readFileSync("Modules/generated/import.json", "utf8"),
);
const wasm = await Module();
wasm.setup();
const paths = new Map();
function visit(node, path = []) {
  const p = [...path, node.name].filter(Boolean);
  for (const i of node.meshes) paths.set(i, p);
  node.children.forEach((n) => visit(n, p));
}
visit(imported.root);
const ids = [...paths].filter(([, p]) => p.at(-1) === "Corpo").map(([i]) => i);
if (
  ids.length !== 1 ||
  !source.toString().includes("NEXT_ASSEMBLY_USAGE_OCCURRENCE('Corpo:1'")
)
  throw Error("Componente Corpo:1 não identificado de forma única");
const round = (v) => Math.round(v * 1e6) / 1e6;
const parts = imported.meshes.map((m, i) => {
  const input = m.attributes.position.array;
  const positions = [];
  // STEP Z-up to editor Y-up, with body bounds aligned to the 5 mm grid.
  for (let j = 0; j < input.length; j += 3)
    positions.push(
      round(input[j] + 7.5),
      round(input[j + 2] + 7.5),
      round(24.4 - input[j + 1]),
    );
  const color = m.color ?? [0.64, 0.67, 0.7];
  return {
    name:
      i === ids[0]
        ? "Corpo:1"
        : m.name || `${paths.get(i).at(-1)} / peça ${i + 1}`,
    printable: i === ids[0],
    color: color.map((v) => Math.round(v * 255)),
    positions,
    indices: m.index.array,
  };
});
const body = parts.find((p) => p.printable);
const m = new wasm.Mesh({
  numProp: 3,
  vertProperties: new Float32Array(body.positions),
  triVerts: new Uint32Array(body.indices),
});
m.merge();
const solid = new wasm.Manifold(m);
console.log("Body", solid.status(), solid.volume(), solid.boundingBox());
if (solid.status() !== "NoError") throw Error("Corpo não manifold");
const clean = solid.getMesh();
body.positions = Array.from(clean.vertProperties);
body.indices = Array.from(clean.triVerts);
const bodyVolume = solid.volume();
solid.delete();
const extents = (p) => ({
  min: [0, 1, 2].map((a) => Math.min(...p.filter((_, i) => i % 3 === a))),
  max: [0, 1, 2].map((a) => Math.max(...p.filter((_, i) => i % 3 === a))),
});
const all = parts.flatMap((p) => p.positions);
const asset = {
  id: "traction-n20-v1",
  label: "Tração N20",
  source: "Modules/Traction N20.step",
  sourceSha256: crypto.createHash("sha256").update(source).digest("hex"),
  printableComponent: "Corpo:1",
  unit: "mm",
  linearDeflectionMm: 0.03,
  bodyVolume,
  bodyBounds: extents(body.positions),
  bounds: extents(all),
  parts,
};
fs.mkdirSync("src/modeling/assets", { recursive: true });
fs.writeFileSync("src/modeling/assets/traction-n20.json", JSON.stringify(asset));
console.log(
  JSON.stringify(
    {
      ...asset,
      parts: parts.map((p) => ({
        name: p.name,
        printable: p.printable,
        triangles: p.indices.length / 3,
      })),
    },
    null,
    2,
  ),
);
