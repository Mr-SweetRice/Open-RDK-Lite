const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
async function main() {
  const source = path.resolve("Modules/Traction N20.step");
  const bytes = fs.readFileSync(source);
  const occt = await require("occt-import-js")();
  const result = occt.ReadStepFile(bytes, {
    linearUnit: "millimeter",
    linearDeflectionType: "absolute_value",
    linearDeflection: 0.03,
    angularDeflection: 0.2,
  });
  if (!result.success) throw Error("Falha ao ler STEP");
  fs.mkdirSync("Modules/generated", { recursive: true });
  fs.writeFileSync("Modules/generated/import.json", JSON.stringify(result));
  console.log(
    JSON.stringify(
      {
        root: result.root,
        meshes: result.meshes.map((m, i) => ({
          i,
          name: m.name,
          color: m.color,
          vertices: m.attributes.position.array.length / 3,
          triangles: m.index.array.length / 3,
          min: [0, 1, 2].map((a) =>
            Math.min(
              ...m.attributes.position.array.filter((_, j) => j % 3 === a),
            ),
          ),
          max: [0, 1, 2].map((a) =>
            Math.max(
              ...m.attributes.position.array.filter((_, j) => j % 3 === a),
            ),
          ),
        })),
        sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      },
      null,
      2,
    ),
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
