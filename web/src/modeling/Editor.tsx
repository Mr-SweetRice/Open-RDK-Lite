import { useEffect, useRef, useState } from "react";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  type Blocks,
  type Cell,
  type Block,
  type Shape,
  makeBlock,
  key,
  validCell,
  LIMIT,
  bounds,
  canPlace,
  canRemove,
} from "./model";
import { SHAPES, polygons } from "./shapes";
import {
  MODULES,
  isGridModule,
  isModule,
  isWheelModule,
  MODULE_LIMIT,
  moduleGridSnap,
  moduleSquares,
  type ModuleShape,
} from "./traction";
import {
  type Pose,
  quaternion,
  orientVector,
  surfacePose,
  isGridPose,
} from "./orientation";
import { normal } from "./mesh";
export type Tool = "add" | "remove" | "paint" | "move";
type Props = {
  blocks: Blocks;
  editable: boolean;
  tool: Tool;
  shape: Shape;
  color: string;
  rotation: number;
  showVisuals: boolean;
  moveSource: Cell | null;
  moveTarget: Cell | null;
  marked: Set<string>;
  center: number;
  wheelLabels: { id: string; text: string; center: Cell }[];
  selectingMotor: boolean;
  selectedMotor: string | null;
  onSelectMotor: (id: string) => void;
  onEdit: (c: Cell, pose: Pose) => void;
};
export function Editor(props: Props) {
  const host = useRef<HTMLDivElement>(null),
    labels = useRef(new Map<string, HTMLButtonElement>()),
    latest = useRef(props),
    api = useRef<
      | {
          sync: () => void;
          preview: () => void;
          center: () => void;
          invalidate: () => void;
        }
      | undefined
    >(undefined);
  latest.current = props;
  const [error, setError] = useState(""),
    [hover, setHover] = useState("Aponte para a grade para começar");
  useEffect(() => {
    const el = host.current!;
    let renderer: T.WebGLRenderer;
    try {
      renderer = new T.WebGLRenderer({ antialias: true });
    } catch {
      setError(
        "Não foi possível iniciar o 3D. Ative WebGL/aceleração gráfica no navegador.",
      );
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    const scene = new T.Scene();
    scene.background = new T.Color("#e3e7ec");
    scene.add(new T.HemisphereLight(0xffffff, 0x65758a, 2.4));
    const sun = new T.DirectionalLight(0xffffff, 3);
    sun.position.set(8, 15, 10);
    scene.add(sun);
    const camera = new T.PerspectiveCamera(42, 1, 0.05, 100000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.mouseButtons = {
      LEFT: undefined,
      MIDDLE: T.MOUSE.PAN,
      RIGHT: T.MOUSE.ROTATE,
    };
    controls.maxPolarAngle = Math.PI - 0.02;
    controls.minDistance = 2;
    const grid = new T.GridHelper(200, 200, 0x98a5b5, 0xc3cbd5);
    grid.position.y = -0.002;
    scene.add(grid);
    const bodyGrid = new T.LineSegments(
      new T.BufferGeometry(),
      new T.LineBasicMaterial({ color: "#123951", depthWrite: false }),
    );
    bodyGrid.renderOrder = 1;
    scene.add(bodyGrid);
    const geometry = new T.BoxGeometry(1, 1, 1),
      material = new T.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.65,
      });
    // Face UVs provide thin outlines in a single instanced draw call.
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec2 vCellUv;",
        )
        .replace("#include <uv_vertex>", "#include <uv_vertex>\nvCellUv = uv;");
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec2 vCellUv;",
        )
        .replace(
          "#include <color_fragment>",
          "#include <color_fragment>\nvec2 edge = min(vCellUv, 1.0-vCellUv); float border = 1.0-smoothstep(0.0,0.018,min(edge.x,edge.y)); diffuseColor.rgb *= 1.0 - border*0.32;",
        );
    };
    const plainMaterial = new T.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
    });
    const meshes = new Map<Shape, T.InstancedMesh>();
    const cellGroups = new Map<Shape, Block[]>();
    for (const shape of SHAPES) {
      let geo: T.BufferGeometry = geometry;
      if (shape.type !== "cube") {
        const positions: number[] = [];
        for (const face of polygons(makeBlock([0, 0, 0], shape.type)))
          for (let i = 1; i < face.length - 1; i++)
            for (const p of [face[0], face[i], face[i + 1]])
              positions.push(...p.map((v) => v - 0.5));
        geo = new T.BufferGeometry();
        geo.setAttribute(
          "position",
          new T.Float32BufferAttribute(positions, 3),
        );
        geo.computeVertexNormals();
      }
      const mesh = new T.InstancedMesh(
        geo,
        shape.type === "cube" ? material : plainMaterial,
        LIMIT,
      );
      mesh.count = 0;
      mesh.userData.shape = shape.type;
      meshes.set(shape.type, mesh);
      scene.add(mesh);
    }
    const visualMeshes: T.InstancedMesh[] = [];
    const moduleMaterials: T.Material[] = [];
    for (const type of Object.keys(MODULES) as ModuleShape[]) {
      for (const part of MODULES[type].parts) {
        const geo = new T.BufferGeometry();
        geo.setAttribute(
          "position",
          new T.Float32BufferAttribute(
            part.positions.map((v) => v / 5 - 0.5),
            3,
          ),
        );
        geo.setIndex(part.indices);
        geo.computeVertexNormals();
        const mat = part.printable
          ? new T.MeshStandardMaterial({
              color: 0xffffff,
              roughness: 0.65,
              flatShading: true,
            })
          : new T.MeshStandardMaterial({
              color: new T.Color().setRGB(
                ...(part.color.map((v) => v / 255) as [number, number, number]),
                T.SRGBColorSpace,
              ),
              roughness: /Pneu|Roda/.test(part.name) ? 0.85 : 0.5,
              metalness: /Pneu|Roda/.test(part.name) ? 0 : 0.35,
              side: isGridModule(type) ? T.DoubleSide : T.FrontSide,
            });
        moduleMaterials.push(mat);
        const mesh = new T.InstancedMesh(geo, mat, MODULE_LIMIT);
        mesh.count = 0;
        mesh.userData.shape = type;
        mesh.userData.visual = !part.printable;
        mesh.name = part.name;
        scene.add(mesh);
        if (part.printable) meshes.set(type, mesh);
        else visualMeshes.push(mesh);
      }
    }
    const ghostMaterial = new T.MeshBasicMaterial({
      color: 0x17ae91,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });
    const ghost = new T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>(
      geometry,
      ghostMaterial,
    );
    ghost.visible = false;
    ghost.scale.setScalar(1.015);
    scene.add(ghost);
    const moduleGhosts = new Map<ModuleShape, T.Group>();
    for (const source of visualMeshes) {
      const type = source.userData.shape as ModuleShape;
      let group = moduleGhosts.get(type);
      if (!group) {
        group = new T.Group();
        moduleGhosts.set(type, group);
        scene.add(group);
      }
      group.add(new T.Mesh(source.geometry, ghostMaterial));
    }
    const ray = new T.Raycaster(),
      pointer = new T.Vector2(),
      plane = new T.Plane(new T.Vector3(0, 1, 0), 0);
    let down: { x: number; y: number; id: number } | undefined;
    let target: Cell | undefined;
    let targetPose: Pose = {};
    let lastPointer: { clientX: number; clientY: number } | undefined;
    let permitted = false;
    let frame = 0;
    const render = () => {
      frame = 0;
      for (const [type, group] of moduleGhosts) {
        group.visible =
          ghost.visible &&
          ghost.geometry === meshes.get(type)!.geometry &&
          latest.current.showVisuals;
        group.position.copy(ghost.position);
        group.rotation.copy(ghost.rotation);
        group.scale.copy(ghost.scale);
      }
      renderer.render(scene, camera);
      for (const { id, center } of latest.current.wheelLabels) {
        const label = labels.current.get(id);
        if (!label) continue;
        const point = new T.Vector3(...center).project(camera);
        label.hidden =
          Math.abs(point.x) > 1 ||
          Math.abs(point.y) > 1 ||
          Math.abs(point.z) > 1;
        if (label.hidden) continue;
        label.style.left = `${(point.x + 1) * 50}%`;
        label.style.top = `${(1 - point.y) * 50}%`;
      }
    };
    const invalidate = () => {
      if (!frame) frame = requestAnimationFrame(render);
    };
    controls.addEventListener("change", () => {
      if (lastPointer) pick(lastPointer);
      invalidate();
    });
    function center() {
      const b = bounds(latest.current.blocks, latest.current.showVisuals);
      const mid = new T.Vector3(
        ...(b.min.map((v, i) => (v + b.max[i]) / 2) as [
          number,
          number,
          number,
        ]),
      );
      const size = Math.max(8, ...b.dimensions.map((v) => v / 5));
      controls.target.copy(mid);
      camera.position
        .copy(mid)
        .add(
          new T.Vector3(1, 0.9, 1.25).normalize().multiplyScalar(size * 2.5),
        );
      controls.update();
      invalidate();
    }
    function sync() {
      const matrix = new T.Matrix4();
      for (const [shape, cubes] of meshes) {
        const cells = [...latest.current.blocks.values()].filter(
          (b) => b.type === shape,
        );
        cellGroups.set(shape, cells);
        cubes.count = cells.length;
        cells.forEach((block, i) => {
          const c = block.position;
          matrix.makeRotationFromQuaternion(quaternion(block.rotation, block));
          matrix.setPosition(
            ...(c.map((v, i) => v + 0.5 + (block.offset?.[i] ?? 0)) as [
              number,
              number,
              number,
            ]),
          );
          cubes.setMatrixAt(i, matrix);
          cubes.setColorAt(
            i,
            new T.Color(
              latest.current.marked.has(key(c)) ? "#ec765c" : block.color,
            ),
          );
        });
        cubes.instanceMatrix.needsUpdate = true;
        if (cubes.instanceColor) cubes.instanceColor.needsUpdate = true;
        cubes.computeBoundingSphere();
      }
      for (const mesh of visualMeshes) {
        const cells = cellGroups.get(mesh.userData.shape) ?? [];
        mesh.count = cells.length;
        mesh.visible = latest.current.showVisuals;
        cells.forEach((b, i) => {
          matrix.makeRotationFromQuaternion(quaternion(b.rotation, b));
          matrix.setPosition(
            ...(b.position.map((v, i) => v + 0.5 + (b.offset?.[i] ?? 0)) as [
              number,
              number,
              number,
            ]),
          );
          mesh.setMatrixAt(i, matrix);
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
      }
      const lineVertices: number[] = [];
      for (const body of latest.current.blocks.values()) {
        if (!isGridModule(body.type)) continue;
        for (const { corners, normal } of moduleSquares(body)) {
          for (let i = 0; i < corners.length; i++) {
            for (const point of [
              corners[i],
              corners[(i + 1) % corners.length],
            ]) {
              lineVertices.push(
                ...point.map((v, axis) => v + normal[axis] * 0.001),
              );
            }
          }
        }
      }
      bodyGrid.geometry.dispose();
      bodyGrid.geometry = new T.BufferGeometry();
      bodyGrid.geometry.setAttribute(
        "position",
        new T.Float32BufferAttribute(lineVertices, 3),
      );
      bodyGrid.visible = lineVertices.length > 0;
      preview();
      invalidate();
    }
    function showGhost(
      cell: Cell,
      shape: Shape,
      rotation: number,
      pose: Pose,
      color: string,
    ) {
      ghost.geometry = meshes.get(shape)!.geometry;
      ghost.quaternion.copy(quaternion(rotation, pose));
      ghost.position.set(
        cell[0] + 0.5 + (pose.offset?.[0] ?? 0),
        cell[1] + 0.5 + (pose.offset?.[1] ?? 0),
        cell[2] + 0.5 + (pose.offset?.[2] ?? 0),
      );
      ghostMaterial.color.set(color);
      ghost.visible = true;
    }
    function keyboardPreview() {
      if (latest.current.selectingMotor) return false;
      const { blocks, editable, moveSource, moveTarget, rotation, tool } =
        latest.current;
      if (!editable || tool !== "move" || !moveSource || !moveTarget)
        return false;
      const origin = key(moveSource);
      const selected = blocks.get(origin);
      if (!selected) return false;
      target = moveTarget;
      targetPose = { up: selected.up, offset: selected.offset };
      permitted = canPlace(
        blocks,
        moveTarget,
        selected.type,
        rotation,
        origin,
        targetPose,
      );
      showGhost(
        moveTarget,
        selected.type,
        rotation,
        targetPose,
        permitted ? "#0da98e" : "#ed624e",
      );
      setHover(
        `${moveTarget.join(" · ")}  /  ${permitted ? "Enter confirma a posição" : "Destino inválido para o encaixe"}`,
      );
      invalidate();
      return true;
    }
    function preview() {
      if (keyboardPreview()) return;
      if (lastPointer) pick(lastPointer);
      else {
        ghost.visible = false;
        invalidate();
      }
    }
    function pick(e: { clientX: number; clientY: number }) {
      lastPointer = { clientX: e.clientX, clientY: e.clientY };
      if (keyboardPreview()) return;
      if (!latest.current.editable) {
        target = undefined;
        permitted = false;
        ghost.visible = false;
        invalidate();
        return;
      }
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        (-(e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      camera.updateMatrixWorld();
      ray.setFromCamera(pointer, camera);
      const selectingMotor = latest.current.selectingMotor;
      const hit = ray.intersectObjects(
        [
          ...meshes.values(),
          ...visualMeshes.filter((m) =>
            selectingMotor
              ? isWheelModule(m.userData.shape)
              : m.userData.shape === "traction",
          ),
        ].filter((m) => m.count > 0 && m.visible),
      )[0];
      const picked =
        hit?.instanceId === undefined
          ? undefined
          : cellGroups.get(hit.object.userData.shape)?.[hit.instanceId];
      if (selectingMotor) {
        target =
          picked && isWheelModule(picked.type) ? picked.position : undefined;
        permitted = !!target;
        ghost.visible = false;
        setHover(target ? "Selecionar motor" : "Clique num motor ou numa roda");
        invalidate();
        return;
      }
      const moving =
        latest.current.tool === "move" && latest.current.moveSource;
      const adding = latest.current.tool === "add" || !!moving;
      const activeShape = moving
        ? (latest.current.blocks.get(key(moving))?.type ?? latest.current.shape)
        : latest.current.shape;
      let gridBlocked = false;
      target = undefined;
      targetPose = {};
      if (hit && picked) {
        const c = picked.position;
        const n = new T.Vector3(
          ...orientVector(
            hit.face!.normal.toArray() as Cell,
            picked.rotation,
            picked,
          ),
        ).normalize();
        const axis = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
        const dominant = axis.indexOf(Math.max(...axis));
        const offset = [0, 0, 0];
        offset[dominant] = Math.sign(n.getComponent(dominant));
        target = adding
          ? [c[0] + offset[0], c[1] + offset[1], c[2] + offset[2]]
          : c;
        if (adding && (isModule(picked.type) || !isGridPose(picked)))
          target = hit.point
            .toArray()
            .map((v, i) =>
              Math.floor(v + offset[i] * 0.001),
            ) as unknown as Cell;
        if (adding && target) {
          let center = hit.point.toArray() as Cell;
          const axial = Math.max(...axis) > 1 - 1e-7;
          if (isGridModule(picked.type)) {
            const square = moduleGridSnap(picked, center, n.toArray() as Cell);
            if (square) {
              center = square;
              target = square.map((v, i) =>
                Math.floor(v + n.getComponent(i) * 0.5),
              ) as unknown as Cell;
            } else {
              target = undefined;
              gridBlocked = true;
            }
          } else if (!isModule(picked.type)) {
            const face = polygons(picked).find((f) => {
              const fn = new T.Vector3(...normal(f[0], f[1], f[2])).normalize();
              return (
                fn.dot(n) > 1 - 1e-7 &&
                Math.abs(new T.Vector3(...f[0]).sub(hit.point).dot(n)) < 1e-6
              );
            });
            if (face)
              center = face.reduce(
                (sum, p) =>
                  sum.map((v, i) => v + p[i] / face.length) as unknown as Cell,
                [0, 0, 0] as Cell,
              );
          }
          if (target)
            targetPose = surfacePose(
              n.toArray() as Cell,
              target,
              center,
              activeShape,
              latest.current.rotation,
              axial && isGridPose(picked) && picked.type !== "traction",
            );
        }
      } else if (adding) {
        const p = ray.ray.intersectPlane(plane, new T.Vector3());
        if (p)
          target = [
            Math.floor(p.x),
            activeShape === "traction" ? 1 : 0,
            Math.floor(p.z),
          ];
      }
      permitted =
        !!target &&
        validCell(target) &&
        (adding
          ? canPlace(
              latest.current.blocks,
              target,
              activeShape,
              latest.current.rotation,
              moving ? key(moving) : undefined,
              targetPose,
            ) && !hit?.object.userData.visual
          : latest.current.tool === "remove"
            ? canRemove(latest.current.blocks, target)
            : latest.current.blocks.has(key(target)));
      ghost.visible = !!target;
      if (target) {
        showGhost(
          target,
          adding ? activeShape : picked!.type,
          adding ? latest.current.rotation : picked!.rotation,
          adding ? targetPose : picked!,
          latest.current.tool === "paint"
            ? latest.current.color
            : adding && permitted
              ? "#0da98e"
              : "#ed624e",
        );
        const label =
          activeShape === "traction"
            ? "tração N20"
            : activeShape === "motor32"
              ? "Corpo1"
              : activeShape === "controller"
                ? "Controlador"
                : SHAPES.find(
                    (s) => s.type === activeShape,
                  )!.label.toLowerCase();
        const action = moving
          ? "Mover para esta posição"
          : adding
            ? "Adicionar " + label
            : latest.current.tool === "paint"
              ? "Pintar bloco"
              : latest.current.tool === "move"
                ? "Selecionar para mover"
                : "Remover bloco";
        const blocked = hit?.object.userData.visual
          ? "Peça visual: conecte ao Corpo:1"
          : (cellGroups.get("motor32")?.length ?? 0) +
                (cellGroups.get("controller")?.length ?? 0) >
              0
            ? latest.current.tool === "remove"
              ? "Esta remoção deixaria blocos soltos"
              : "Use a grade de um módulo ou a face de um bloco conectado"
            : "Posição inválida";
        setHover(`${target.join(" · ")}  /  ${permitted ? action : blocked}`);
      } else
        setHover(
          gridBlocked
            ? "Use as linhas de 5 × 5 mm do módulo"
            : "Aponte para um bloco",
        );
      invalidate();
    }
    const move = (e: PointerEvent) => {
      pick(e);
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4)
        down = undefined;
    };
    const start = (e: PointerEvent) => {
      if (!latest.current.editable) return;
      if (e.button === 0 && e.buttons === 1) {
        down = { x: e.clientX, y: e.clientY, id: e.pointerId };
        renderer.domElement.setPointerCapture(e.pointerId);
      } else down = undefined;
    };
    const end = (e: PointerEvent) => {
      if (
        down &&
        e.button === 0 &&
        e.pointerId === down.id &&
        Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 4
      ) {
        pick(e);
        if (target && permitted) {
          if (latest.current.selectingMotor)
            latest.current.onSelectMotor(key(target));
          else latest.current.onEdit(target, targetPose);
        }
      }
      down = undefined;
    };
    const cancel = () => {
      lastPointer = undefined;
      down = undefined;
      preview();
    };
    const leave = () => {
      down = undefined;
      if (
        latest.current.tool !== "add" &&
        !(latest.current.tool === "move" && latest.current.moveSource)
      ) {
        lastPointer = undefined;
        ghost.visible = false;
      }
      invalidate();
    };
    const context = (e: Event) => e.preventDefault();
    renderer.domElement.addEventListener("pointermove", move);
    renderer.domElement.addEventListener("pointerdown", start);
    renderer.domElement.addEventListener("pointerup", end);
    renderer.domElement.addEventListener("pointercancel", cancel);
    renderer.domElement.addEventListener("pointerleave", leave);
    renderer.domElement.addEventListener("contextmenu", context);
    const resize = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return;
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
      invalidate();
    });
    resize.observe(el);
    api.current = {
      sync,
      center,
      preview,
      invalidate,
    };
    sync();
    center();
    return () => {
      api.current = undefined;
      resize.disconnect();
      controls.dispose();
      cancelAnimationFrame(frame);
      for (const mesh of meshes.values()) {
        mesh.geometry.dispose();
        mesh.dispose();
      }
      for (const mesh of visualMeshes) {
        mesh.geometry.dispose();
        mesh.dispose();
      }
      moduleMaterials.forEach((m) => m.dispose());
      material.dispose();
      plainMaterial.dispose();
      ghostMaterial.dispose();
      grid.geometry.dispose();
      (grid.material as T.Material).dispose();
      bodyGrid.geometry.dispose();
      bodyGrid.material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);
  useEffect(
    () => api.current?.sync(),
    [props.blocks, props.editable, props.marked, props.showVisuals],
  );
  useEffect(
    () => api.current?.preview(),
    [
      props.tool,
      props.selectingMotor,
      props.shape,
      props.rotation,
      props.color,
      props.moveSource,
      props.moveTarget,
    ],
  );
  useEffect(() => api.current?.center(), [props.center]);
  useEffect(() => api.current?.invalidate(), [props.wheelLabels]);
  return (
    <div
      className="viewport"
      ref={host}
      aria-label="Editor tridimensional"
      data-selecting-motor={props.selectingMotor}
    >
      <div className="view-label">
        <span className="live-dot" /> PERSPECTIVA <span>Y ↑</span>
      </div>
      {error ? (
        <div className="empty-hint">{error}</div>
      ) : (
        props.editable &&
        !props.blocks.size && (
          <div className="empty-hint">
            <strong>Seu próximo robô começa aqui.</strong>
            <span>Clique na grade para colocar o primeiro cubo.</span>
          </div>
        )
      )}
      {props.wheelLabels.map(({ id, text }) => (
        <button
          key={id}
          type="button"
          className="wheel-channel-label"
          data-selected={props.selectedMotor === id}
          aria-label={`Configurar ${text}`}
          disabled={!props.editable}
          onClick={() => props.onSelectMotor(id)}
          ref={(node) => {
            if (node) labels.current.set(id, node);
            else labels.current.delete(id);
          }}
        >
          {text}
        </button>
      ))}
      <div className="coordinates">
        {props.editable ? hover : "Prévia do time-lapse"}
      </div>
      <div className="scale-tag">1 célula = 5 mm</div>
    </div>
  );
}
