import {
  type Block,
  type Cell,
  type PrimitiveShape,
  type Shape,
} from "./model";
import { transformPoint } from "./orientation";
import { isModule } from "./traction";
export const SHAPES: {
  type: PrimitiveShape;
  label: string;
  description: string;
  volume: number;
}[] = [
  { type: "cube", label: "Cubo", description: "Faces retas", volume: 1 },
  {
    type: "wedge",
    label: "Prisma triangular",
    description: "Rampa de 45°",
    volume: 1 / 2,
  },
  {
    type: "pyramid",
    label: "Pirâmide",
    description: "Ponta central",
    volume: 1 / 3,
  },
  {
    type: "corner",
    label: "Canto",
    description: "Ponta de canto",
    volume: 1 / 6,
  },
];
export const shapeVolume = (type: Shape) =>
  SHAPES.find((s) => s.type === type)!.volume;
const definitions: Record<
  PrimitiveShape,
  { vertices: Cell[]; faces: number[][] }
> = {
  cube: {
    vertices: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
      [0, 1, 0],
      [1, 1, 0],
      [1, 1, 1],
      [0, 1, 1],
    ],
    faces: [
      [0, 1, 2, 3],
      [4, 7, 6, 5],
      [0, 4, 5, 1],
      [3, 2, 6, 7],
      [0, 3, 7, 4],
      [1, 5, 6, 2],
    ],
  },
  wedge: {
    vertices: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
      [0, 1, 0],
      [1, 1, 0],
    ],
    faces: [
      [0, 1, 2, 3],
      [0, 4, 5, 1],
      [0, 3, 4],
      [1, 5, 2],
      [3, 2, 5, 4],
    ],
  },
  pyramid: {
    vertices: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
      [0.5, 1, 0.5],
    ],
    faces: [
      [0, 1, 2, 3],
      [0, 4, 1],
      [1, 4, 2],
      [2, 4, 3],
      [3, 4, 0],
    ],
  },
  corner: {
    vertices: [
      [0, 0, 0],
      [1, 0, 0],
      [0, 0, 1],
      [0, 1, 0],
    ],
    faces: [
      [0, 1, 2],
      [0, 3, 1],
      [0, 2, 3],
      [1, 3, 2],
    ],
  },
};
export function rotate(p: Cell, rotation: number): Cell {
  let [x, y, z] = p;
  for (let i = 0; i < rotation; i++) [x, z] = [z, 1 - x];
  return [x, y, z];
}
export function polygons(block: Block): Cell[][] {
  if (isModule(block.type))
    throw Error("Use a união CAD para exportar módulos de tração.");
  const def = definitions[block.type];
  return def.faces.map((face) =>
    face.map((i) => {
      return transformPoint(def.vertices[i], block);
    }),
  );
}
