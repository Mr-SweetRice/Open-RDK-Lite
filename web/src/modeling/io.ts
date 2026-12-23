import {
  type Blocks,
  type Cell,
  key,
  SIZE,
  LIMIT,
  validCell,
  makeBlock,
  DEFAULT_COLOR,
  MOTOR_CHANNELS,
  type MotorAssignment,
  canPlace,
  validModuleConstruction,
} from "./model";
import { SHAPES } from "./shapes";
import { normal } from "./mesh";
import { engravePrintMesh, printable } from "./cad";
import {
  MODULES,
  isModule,
  isWheelModule,
  supportsModuleSource,
} from "./traction";
import { validPose, type Pose } from "./orientation";
import { wheelOptionsCm } from "../../shared/robotGeometry.json";
export function serialize(blocks: Blocks) {
  const entries = [...blocks.values()];
  const modules = entries.flatMap((block) => {
    if (!isModule(block.type)) return [];
    const module = MODULES[block.type];
    return [[module.id, module.sourceSha256]];
  });
  return JSON.stringify(
    {
      schemaVersion: entries.some((b) => b.motor)
        ? 5
        : entries.some((b) => b.up || b.offset)
          ? 4
          : modules.length
            ? 3
            : 2,
      modules: modules.length ? Object.fromEntries(modules) : undefined,
      blockSizeMm: SIZE,
      blocks: entries.map((c) => ({
        type: c.type,
        color: c.color,
        rotation: c.rotation,
        up: c.up,
        offset: c.offset,
        motor: c.motor,
        x: c.position[0],
        y: c.position[1],
        z: c.position[2],
      })),
    },
    null,
    2,
  );
}
export function parseProject(text: string): Blocks {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Error("JSON inválido. Escolha um arquivo de projeto válido.");
  }
  if (
    !data ||
    ![1, 2, 3, 4, 5].includes(data.schemaVersion) ||
    data.blockSizeMm !== SIZE ||
    !Array.isArray(data.blocks)
  )
    throw Error("Formato incompatível: use esquema 1 a 5 e células de 5 mm.");
  if (data.blocks.length > LIMIT)
    throw Error(`Limite de ${LIMIT} cubos por projeto.`);
  const blocks: Blocks = new Map();
  const channels = new Set<MotorAssignment["channel"]>();
  for (const b of data.blocks) {
    const type: unknown = b?.type;
    if (
      !b ||
      !(
        SHAPES.some((s) => s.type === b.type) ||
        (data.schemaVersion >= 3 && isModule(b.type))
      ) ||
      (data.schemaVersion === 1 && b.type !== "cube")
    )
      throw Error("O projeto contém um formato de bloco não suportado.");
    const c: Cell = [b.x, b.y, b.z];
    if (!validCell(c))
      throw Error(
        "Coordenadas devem ser inteiras entre −10.000 e 10.000; Y deve ser positivo ou zero.",
      );
    if (blocks.has(key(c)))
      throw Error("O projeto contém cubos duplicados na mesma célula.");
    const color = data.schemaVersion === 1 ? DEFAULT_COLOR : b.color;
    const rotation = data.schemaVersion === 1 ? 0 : b.rotation;
    if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color))
      throw Error("Cor inválida: use uma cor hexadecimal, como #4381b6.");
    if (!Number.isInteger(rotation) || rotation < 0 || rotation > 3)
      throw Error("Rotação inválida: use 0, 1, 2 ou 3 quartos de volta.");
    const pose: Pose = {};
    if (b.up !== undefined) pose.up = b.up;
    if (b.offset !== undefined) pose.offset = b.offset;
    if (
      (data.schemaVersion < 4 && (pose.up || pose.offset)) ||
      !validPose(pose)
    )
      throw Error(
        "Orientação inválida: use esquema 4 ou superior, normal unitária e deslocamento finito.",
      );
    if (
      isModule(type) &&
      !supportsModuleSource(type, data.modules?.[MODULES[type].id])
    )
      throw Error("O projeto referencia uma versão diferente de um módulo.");
    if (!canPlace(blocks, c, b.type, rotation, undefined, pose, false))
      throw Error(
        "Posição inválida: mantenha a peça acima do plano e não sobreponha módulos (limite de 32).",
      );
    const block = makeBlock(c, b.type, color.toLowerCase(), rotation, pose);
    if (b.motor !== undefined) {
      const motor = b.motor as MotorAssignment | null;
      if (
        data.schemaVersion < 5 ||
        !isWheelModule(type) ||
        !motor ||
        !MOTOR_CHANNELS.includes(motor.channel) ||
        !["left", "right", "auxiliary"].includes(motor.side) ||
        channels.has(motor.channel)
      )
        throw Error(
          "Use canais M1 a M4 distintos e indique o lado de cada motor.",
        );
      channels.add(motor.channel);
      block.motor = { channel: motor.channel, side: motor.side };
      if (motor.diameterCm !== undefined) {
        if (!wheelOptionsCm.includes(motor.diameterCm))
          throw Error("Use rodas de 22 ou 32 mm.");
        block.motor.diameterCm = motor.diameterCm;
      }
    }
    blocks.set(key(c), block);
  }
  if (!validModuleConstruction(blocks)) {
    throw Error(
      "Conecte os blocos por faces a um quadrado de 5 × 5 mm de um módulo.",
    );
  }
  return blocks;
}
export async function exportSTL(blocks: Blocks): Promise<ArrayBuffer> {
  const { mesh, report } = await printable(blocks);
  if (!report.ok) throw Error(report.problems.join(" "));
  return meshSTL(await engravePrintMesh(mesh));
}
export function meshSTL(mesh: import("./mesh").MeshData): ArrayBuffer {
  const buffer = new ArrayBuffer(84 + mesh.triangles.length * 50),
    view = new DataView(buffer);
  new Uint8Array(buffer).set(
    new TextEncoder().encode("Construtor de Robos 3D | millimeters | Z up"),
  );
  view.setUint32(80, mesh.triangles.length, true);
  let offset = 84;
  for (const t of mesh.triangles) {
    const points = t.map((i) => mesh.vertices[i]);
    const n = normal(points[0], points[1], points[2]),
      len = Math.hypot(...n);
    for (const p of [n.map((v) => v / len), ...points])
      for (const v of p) {
        view.setFloat32(offset, v, true);
        offset += 4;
      }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return buffer;
}
export function download(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
