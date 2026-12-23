import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  Box,
  Activity,
  Plus,
  Minus,
  Undo2,
  Redo2,
  Focus,
  FilePlus2,
  FolderOpen,
  Save,
  Download,
  CheckCircle2,
  TriangleAlert,
  MousePointer2,
  Move3D,
  Paintbrush,
  RotateCw,
  Cog,
  Move,
  PanelLeft,
  PanelRight,
  X,
  Maximize,
  Minimize,
  CircuitBoard,
  Circle,
  Clapperboard,
  Play,
  Square,
} from "lucide-react";
import { Editor, type Tool } from "./Editor";
import {
  History,
  bounds,
  type Cell,
  type Shape,
  DEFAULT_COLOR,
  MODEL_STORAGE_KEY,
  MOTOR_CHANNELS,
  type MotorAssignment,
  key,
  validCell,
  type Blocks,
} from "./model";
import { SHAPES } from "./shapes";
import { serialize, parseProject, download, exportSTL } from "./io";
import { validate } from "./validation";
import {
  hasModules,
  requiresCAD,
  printable,
  type PrintResult,
  type Report,
} from "./cad";
import type { Pose } from "./orientation";
import { isModule } from "./traction";
import { useModelTimelapse } from "./modelTimelapse";
import { modelWheels, modelDrive, type ModelDrive } from "./modelDrive";
import { wheelOptionsCm } from "../../shared/robotGeometry.json";
const noMarks = new Set<string>();
function restore() {
  try {
    const text = localStorage.getItem(MODEL_STORAGE_KEY);
    return {
      history: new History(text ? parseProject(text) : undefined),
      error: "",
    };
  } catch {
    return {
      history: new History(),
      error: "Não foi possível recuperar o rascunho local. Abra um JSON salvo.",
    };
  }
}
export function Modeling({
  active,
  onDriveChange,
}: {
  active: boolean;
  onDriveChange: (drive: ModelDrive | null) => void;
}) {
  const [initial] = useState(restore),
    [history, setHistory] = useState(initial.history),
    [revision, setRevision] = useState(0),
    [tool, setTool] = useState<Tool>("add"),
    [shape, setShape] = useState<Shape>("cube"),
    [color, setColor] = useState(DEFAULT_COLOR),
    [rotation, setRotation] = useState(0),
    [showVisuals, setShowVisuals] = useState(true),
    [panel, setPanel] = useState<
      "tools" | "inspector" | "timelapse" | "motors" | null
    >(null),
    [nativeFullscreen, setNativeFullscreen] = useState(false),
    [fillWindow, setFillWindow] = useState(false),
    [selectedMotor, setSelectedMotor] = useState<string | null>(null),
    [selectedMove, setSelectedMove] = useState<{
      from: Cell;
      to: Cell | null;
    } | null>(null),
    [center, setCenter] = useState(0),
    [message, setMessage] = useState(initial.error),
    [saved, setSaved] = useState(serialize(initial.history.blocks)),
    [storageStatus, setStorageStatus] = useState("Rascunho local");
  const file = useRef<HTMLInputElement>(null);
  const timelapse = useModelTimelapse(active);
  const model = useRef<HTMLDivElement>(null);
  const motorChannelInputs = useRef(new Map<string, HTMLSelectElement>());
  const moveSource = selectedMove?.from ?? null;
  const moveTarget = selectedMove?.to ?? null;
  const setMoveSource = (from: Cell | null) =>
    setSelectedMove(from ? { from, to: null } : null);
  const fullscreen = nativeFullscreen || fillWindow;
  useEffect(() => {
    const update = () =>
      setNativeFullscreen(document.fullscreenElement === model.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  const toggleFullscreen = async () => {
    if (fillWindow) {
      setFillWindow(false);
    } else if (document.fullscreenElement === model.current) {
      await document.exitFullscreen();
    } else if (model.current) {
      try {
        await model.current.requestFullscreen();
      } catch {
        setFillWindow(true);
      }
    }
  };
  const blocks = history.blocks;
  const visibleBlocks = timelapse.preview ?? blocks;
  const wheels = useMemo(() => modelWheels(blocks), [blocks]);
  const drive = useMemo(() => modelDrive(wheels), [wheels]);
  useEffect(() => {
    if (selectedMotor && !wheels.some(({ id }) => id === selectedMotor))
      setSelectedMotor(null);
  }, [wheels, selectedMotor]);
  useEffect(() => {
    if (panel !== "motors" || !selectedMotor) return;
    const channel = motorChannelInputs.current.get(selectedMotor);
    channel?.scrollIntoView({ block: "nearest", inline: "nearest" });
    channel?.focus({ preventScroll: true });
  }, [panel, selectedMotor]);
  useEffect(() => onDriveChange(drive), [drive, onDriveChange]);
  const wheelLabels = useMemo(() => {
    const visibleWheels =
      visibleBlocks === blocks ? wheels : modelWheels(visibleBlocks);
    return visibleWheels.flatMap(({ id, block, center }, index) => {
      const text = block.motor
        ? `M${block.motor.channel}`
        : `Roda ${index + 1}`;
      return block.motor || panel === "motors" ? [{ id, center, text }] : [];
    });
  }, [visibleBlocks, blocks, wheels, panel]);
  const json = useMemo(() => serialize(blocks), [blocks]);
  const dirty = json !== saved;
  const simpleReport = useMemo(
    () => (requiresCAD(blocks) ? null : validate(blocks)),
    [blocks],
  );
  const [cadResult, setCadResult] = useState<{
    blocks: Blocks;
    result: PrintResult;
  } | null>(null);
  const pendingReport: Report = {
    ok: false,
    problems: ["Validação da união do corpo em andamento…"],
    marked: new Set(),
    components: 0,
    triangles: 0,
  };
  const report =
    simpleReport ??
    (cadResult?.blocks === blocks ? cadResult.result.report : pendingReport);
  const dimensions = useMemo(
    () => bounds(visibleBlocks).dimensions,
    [visibleBlocks],
  );
  useEffect(() => {
    if (simpleReport) return;
    let active = true;
    const timer = setTimeout(() => {
      printable(blocks)
        .then((result) => {
          if (active) setCadResult({ blocks, result });
        })
        .catch((err) => {
          if (active)
            setCadResult({
              blocks,
              result: {
                mesh: { vertices: [], triangles: [], owners: [] },
                report: {
                  ...pendingReport,
                  problems: ["Falha na união CAD: " + (err as Error).message],
                  marked: new Set(blocks.keys()),
                },
              },
            });
        });
    }, 20);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [blocks, simpleReport]);
  useEffect(() => {
    if (tool !== "move") setMoveSource(null);
  }, [tool]);
  const refresh = () => {
    timelapse.record(history.blocks);
    setRevision((r) => r + 1);
  };
  const selectMotor = (id: string) => {
    if (timelapse.playing) return;
    setMoveSource(null);
    setSelectedMotor(id);
    setPanel("motors");
  };
  const assignMotor = (cell: Cell, motor?: MotorAssignment) => {
    if (!timelapse.playing && history.assignMotor(cell, motor)) refresh();
  };
  const finishMove = (from: Cell, to: Cell, pose?: Pose) => {
    if (!history.move(from, to, rotation, pose)) {
      setMessage("Escolha um destino livre que mantenha os encaixes.");
      return;
    }
    setMoveSource(null);
    refresh();
    setMessage("Peça movida.");
  };
  const undo = () => {
    if (timelapse.playing) return;
    setMoveSource(null);
    history.undo();
    refresh();
  };
  const redo = () => {
    if (timelapse.playing) return;
    setMoveSource(null);
    history.redo();
    refresh();
  };
  useEffect(() => {
    setStorageStatus("Salvando…");
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(MODEL_STORAGE_KEY, json);
        setStorageStatus("Salvo neste navegador");
      } catch {
        setStorageStatus("Falha ao salvar no navegador");
        setMessage(
          "Armazenamento indisponível ou cheio. Baixe o projeto em JSON.",
        );
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [json]);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof Element &&
        e.target.closest("input,textarea,select,[contenteditable]")
      )
        return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (!timelapse.playing && e.key.toLowerCase() === "i" && !e.repeat) {
          e.preventDefault();
          setPanel((current) => (current === "tools" ? null : "tools"));
        }
        if (e.key === "Escape") {
          if (timelapse.playing) {
            timelapse.stopPlayback();
            return;
          }
          setMoveSource(null);
          setPanel(null);
          setFillWindow(false);
        }
        if (timelapse.playing) return;
        if (tool === "move" && moveSource) {
          if (e.key === "Enter" && moveTarget) {
            e.preventDefault();
            finishMove(moveSource, moveTarget);
            return;
          }
          const directions: Record<string, Cell> = {
            ArrowLeft: [-1, 0, 0],
            ArrowRight: [1, 0, 0],
            ArrowUp: e.shiftKey ? [0, 1, 0] : [0, 0, -1],
            ArrowDown: e.shiftKey ? [0, -1, 0] : [0, 0, 1],
          };
          const offset = directions[e.key];
          if (offset) {
            e.preventDefault();
            setSelectedMove((current) => {
              if (!current) return null;
              const [x, y, z] = current.to ?? current.from;
              const to: Cell = [x + offset[0], y + offset[1], z + offset[2]];
              return validCell(to) ? { ...current, to } : current;
            });
            return;
          }
        }
        if (e.key.toLowerCase() === "a") setTool("add");
        if (e.key.toLowerCase() === "r") setTool("remove");
        if (e.key.toLowerCase() === "p") setTool("paint");
        if (e.key.toLowerCase() === "q") setRotation((r) => (r + 1) % 4);
        if (e.key.toLowerCase() === "m") setTool("move");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    active,
    history,
    revision,
    timelapse.playing,
    tool,
    moveSource,
    moveTarget,
    rotation,
  ]);
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, [dirty]);
  const replace = (h: History) => {
    if (timelapse.playing) return;
    if (
      dirty &&
      !confirm(
        "Há alterações ainda não baixadas em JSON. Substituir o projeto atual?",
      )
    )
      return;
    setHistory(h);
    setSelectedMotor(null);
    timelapse.record(h.blocks);
    setMoveSource(null);
    setSaved(serialize(h.blocks));
    setCenter((c) => c + 1);
    setMessage("Projeto pronto para editar.");
  };
  const save = () => {
    download(json, "robo.projeto.json", "application/json");
    setSaved(json);
    setMessage(
      "Projeto JSON baixado. Guarde este arquivo para continuar depois.",
    );
  };
  const open = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      if (f.size > 10 * 1024 * 1024) throw Error("O arquivo excede 10 MB.");
      const next = parseProject(await f.text());
      replace(new History(next));
    } catch (err) {
      setMessage((err as Error).message);
    }
  };
  const edit = (c: Cell, pose: Pose = {}) => {
    if (timelapse.playing) return;
    if (tool === "move") {
      if (!moveSource) {
        const b = blocks.get(key(c));
        if (b) {
          setMoveSource(c);
          setRotation(b.rotation);
          setMessage(
            "Setas deslocam. Shift + ↑/↓ sobe ou desce. Enter confirma e Esc cancela.",
          );
        }
      } else {
        finishMove(moveSource, c, pose);
      }
      return;
    }
    if (
      tool === "paint"
        ? history.paint(c, color)
        : history.edit(c, tool === "add", shape, color, rotation, pose)
    ) {
      refresh();
      setMessage("");
    }
  };
  const stl = async () => {
    try {
      download(await exportSTL(blocks), "robo.stl", "model/stl");
      setMessage(
        "STL baixado. No fatiador, use milímetros. A base está em Z = 0.",
      );
    } catch (e) {
      setMessage((e as Error).message);
    }
  };
  return (
    <div className={fillWindow ? "app model-fill-window" : "app"} ref={model}>
      <header>
        <div className="brand">
          <div className="brand-icon">
            <Box size={24} />
          </div>
          <div>
            <h1>Modelagem 3D</h1>
          </div>
        </div>
        <div className="header-actions">
          <span className="local">
            <span className="live-dot" /> 100% local
          </span>
          <button
            disabled={timelapse.playing}
            onClick={() => replace(new History())}
          >
            <FilePlus2 size={17} />
            Novo projeto
          </button>
          <button
            disabled={timelapse.playing}
            onClick={() => file.current?.click()}
          >
            <FolderOpen size={17} />
            Abrir
          </button>
          <button disabled={timelapse.playing} onClick={save}>
            <Save size={17} />
            Salvar projeto
          </button>
        </div>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          onChange={open}
          hidden
          aria-label="Abrir arquivo JSON"
        />
      </header>
      <div className="workspace">
        <main>
          <div className="canvas-toolbar">
            <div>
              <span className="project-dot" /> Projeto {dirty ? "•" : ""}
              <span className="subtle"> / Editor 3D</span>
            </div>
            <div className="toolbar-buttons">
              <button
                type="button"
                className="model-tools-button"
                disabled={timelapse.playing}
                aria-expanded={panel === "tools"}
                aria-controls="model-tools"
                aria-keyshortcuts="I"
                onClick={() =>
                  setPanel((current) => (current === "tools" ? null : "tools"))
                }
              >
                <PanelLeft size={17} /> Ferramentas <kbd>I</kbd>
              </button>
              <button
                type="button"
                className="model-inspector-button"
                aria-label="Sua construção"
                aria-expanded={panel === "inspector"}
                aria-controls="model-inspector"
                onClick={() =>
                  setPanel((current) =>
                    current === "inspector" ? null : "inspector",
                  )
                }
              >
                <PanelRight size={17} />
              </button>
              <button
                aria-label="Desfazer"
                title="Desfazer (Ctrl+Z)"
                disabled={timelapse.playing || !history.past.length}
                onClick={undo}
              >
                <Undo2 size={18} />
              </button>
              <button
                aria-label="Refazer"
                title="Refazer (Ctrl+Shift+Z)"
                disabled={timelapse.playing || !history.future.length}
                onClick={redo}
              >
                <Redo2 size={18} />
              </button>
              <i />
              <button onClick={() => setCenter((c) => c + 1)}>
                <Focus size={17} />
                Centralizar
              </button>
              <button
                type="button"
                className="model-motors-button"
                aria-expanded={panel === "motors"}
                aria-controls="model-motors"
                disabled={timelapse.playing}
                onClick={() => {
                  setMoveSource(null);
                  setPanel((current) =>
                    current === "motors" ? null : "motors",
                  );
                }}
              >
                <Activity size={17} /> Motores
              </button>
              <button
                type="button"
                aria-label="Time-lapse"
                title="Gravação da modelagem"
                aria-expanded={panel === "timelapse"}
                aria-controls="model-timelapse"
                className="model-timelapse-button"
                onClick={() =>
                  setPanel((current) =>
                    current === "timelapse" ? null : "timelapse",
                  )
                }
              >
                <Clapperboard size={17} /> Time-lapse
              </button>
              <button
                type="button"
                aria-pressed={fullscreen}
                aria-label={fullscreen ? "Sair da tela cheia" : "Tela cheia"}
                onClick={toggleFullscreen}
              >
                {fullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
                {fullscreen ? "Sair da tela cheia" : "Tela cheia"}
              </button>
            </div>
          </div>
          <div className="model-stage">
            <aside
              id="model-motors"
              className="tools model-tools model-motors"
              aria-label="Motores e odometria"
              hidden={panel !== "motors"}
            >
              <div className="model-menu-heading">
                <h2>Motores e odometria</h2>
                <button
                  type="button"
                  onClick={() => setPanel(null)}
                  aria-label="Fechar motores"
                >
                  <X size={18} />
                </button>
              </div>
              {wheels.length ? (
                <>
                  <p>
                    Clique num motor ou numa roda na cena 3D. Escolha o canal e
                    o lado da roda olhando na direção de avanço.
                  </p>
                  <div className="model-motor-list">
                    {wheels.map(({ id, block, diameterCm }, index) => {
                      const motor = block.motor;
                      const name = `Roda ${index + 1}`;
                      return (
                        <fieldset
                          key={id}
                          disabled={timelapse.playing}
                          data-selected={id === selectedMotor}
                        >
                          <legend>
                            {motor ? `${name} · M${motor.channel}` : name}
                          </legend>
                          <label>
                            Canal
                            <select
                              ref={(node) => {
                                if (node)
                                  motorChannelInputs.current.set(id, node);
                                else motorChannelInputs.current.delete(id);
                              }}
                              aria-label={`Canal da roda ${index + 1}`}
                              value={motor?.channel ?? ""}
                              onChange={(event) => {
                                const channel = MOTOR_CHANNELS.find(
                                  (value) =>
                                    String(value) === event.target.value,
                                );
                                assignMotor(
                                  block.position,
                                  channel
                                    ? {
                                        ...motor,
                                        channel,
                                        side: motor?.side ?? "auxiliary",
                                      }
                                    : undefined,
                                );
                              }}
                            >
                              <option value="">Sem canal</option>
                              {MOTOR_CHANNELS.map((channel) => (
                                <option
                                  key={channel}
                                  value={channel}
                                  disabled={wheels.some(
                                    (other) =>
                                      other.id !== id &&
                                      other.block.motor?.channel === channel,
                                  )}
                                >
                                  M{channel}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            Lado
                            <select
                              aria-label={`Lado da roda ${index + 1}`}
                              disabled={!motor}
                              value={motor?.side ?? "auxiliary"}
                              onChange={(event) => {
                                if (motor)
                                  assignMotor(block.position, {
                                    ...motor,
                                    side: event.target
                                      .value as MotorAssignment["side"],
                                  });
                              }}
                            >
                              <option value="auxiliary">Auxiliar</option>
                              <option value="left">Esquerda</option>
                              <option value="right">Direita</option>
                            </select>
                          </label>
                          <label>
                            Diâmetro
                            <select
                              aria-label={`Diâmetro da roda ${index + 1}`}
                              disabled={!motor}
                              value={diameterCm}
                              onChange={(event) => {
                                if (motor)
                                  assignMotor(block.position, {
                                    ...motor,
                                    diameterCm: Number(event.target.value),
                                  });
                              }}
                            >
                              {wheelOptionsCm.map((cm) => (
                                <option key={cm} value={cm}>
                                  {cm * 10} mm
                                </option>
                              ))}
                            </select>
                          </label>
                        </fieldset>
                      );
                    })}
                  </div>
                  {drive?.problem ? (
                    <p role="status">{drive.problem}</p>
                  ) : (
                    <p role="status">
                      <strong>Distância entre rodas</strong>{" "}
                      {drive?.track.toLocaleString("pt-BR", {
                        maximumFractionDigits: 2,
                      })}{" "}
                      cm
                    </p>
                  )}
                </>
              ) : (
                <p>
                  Adicione módulos com roda para associar os canais M1 a M4.
                </p>
              )}
            </aside>
            <aside
              id="model-timelapse"
              className="tools model-tools model-timelapse"
              aria-label="Gravação da modelagem"
              hidden={panel !== "timelapse"}
            >
              <div className="model-menu-heading">
                <h2>Time-lapse</h2>
                <button
                  type="button"
                  onClick={() => setPanel(null)}
                  aria-label="Fechar time-lapse"
                >
                  <X size={18} />
                </button>
              </div>
              <p>Grave as edições da peça e reproduza a sequência em loop.</p>
              <div className="model-timelapse-actions">
                <button
                  type="button"
                  disabled={timelapse.playing}
                  onClick={
                    timelapse.recording
                      ? timelapse.stopRecording
                      : () => timelapse.startRecording(blocks)
                  }
                >
                  {timelapse.recording ? (
                    <Square size={16} />
                  ) : (
                    <Circle size={16} />
                  )}
                  {timelapse.recording ? "Encerrar gravação" : "Gravar"}
                </button>
                <button
                  type="button"
                  disabled={timelapse.recording || !timelapse.hasRecording}
                  onClick={
                    timelapse.playing
                      ? timelapse.stopPlayback
                      : timelapse.startPlayback
                  }
                >
                  {timelapse.playing ? (
                    <Square size={16} />
                  ) : (
                    <Play size={16} />
                  )}
                  {timelapse.playing
                    ? "Parar reprodução"
                    : "Reproduzir em loop"}
                </button>
              </div>
              {timelapse.emptyTake && <p>Nenhuma alteração gravada.</p>}
              {!timelapse.recording && timelapse.hasRecording && (
                <p>
                  {timelapse.total}{" "}
                  {timelapse.total === 1
                    ? "alteração gravada"
                    : "alterações gravadas"}
                </p>
              )}
            </aside>
            <aside
              id="model-tools"
              className="tools model-tools"
              aria-label="Ferramentas de modelagem"
              hidden={panel !== "tools"}
            >
              <div className="model-menu-heading">
                <h2>Ferramentas</h2>
                <button
                  type="button"
                  onClick={() => setPanel(null)}
                  aria-label="Fechar ferramentas"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="tool-list">
                <button
                  className={tool === "add" ? "tool selected" : "tool"}
                  aria-pressed={tool === "add"}
                  onClick={() => setTool("add")}
                >
                  <Plus />
                  <span>
                    <strong>Adicionar</strong>
                    <small>Colocar um bloco</small>
                  </span>
                  <kbd>A</kbd>
                </button>
                <button
                  className={
                    tool === "remove" ? "tool selected danger" : "tool"
                  }
                  aria-pressed={tool === "remove"}
                  onClick={() => setTool("remove")}
                >
                  <Minus />
                  <span>
                    <strong>Remover</strong>
                    <small>Apagar um bloco</small>
                  </span>
                  <kbd>R</kbd>
                </button>
                <button
                  className={tool === "paint" ? "tool selected" : "tool"}
                  aria-pressed={tool === "paint"}
                  onClick={() => setTool("paint")}
                >
                  <Paintbrush />
                  <span>
                    <strong>Pintar</strong>
                    <small>Aplicar a cor escolhida</small>
                  </span>
                  <kbd>P</kbd>
                </button>
                <button
                  className={tool === "move" ? "tool selected" : "tool"}
                  aria-pressed={tool === "move"}
                  onClick={() => {
                    setTool("move");
                    setMoveSource(null);
                  }}
                >
                  <Move />
                  <span>
                    <strong>Mover</strong>
                    <small>
                      {moveSource
                        ? "Setas para mover · Shift + ↑/↓ para subir ou descer"
                        : "Selecionar e reposicionar"}
                    </small>
                  </span>
                  <kbd>M</kbd>
                </button>
              </div>
              <div className="shape-panel">
                <div className="section-heading">FORMATO DO BLOCO</div>
                <div className="shape-grid">
                  {SHAPES.map((s) => (
                    <button
                      key={s.type}
                      aria-label={s.label}
                      aria-pressed={shape === s.type}
                      className={
                        shape === s.type
                          ? "shape-choice active"
                          : "shape-choice"
                      }
                      onClick={() => {
                        setShape(s.type);
                        setTool("add");
                      }}
                    >
                      <ShapeIcon shape={s.type} />
                      <strong>{s.label}</strong>
                      <small>{s.description}</small>
                    </button>
                  ))}
                </div>
                <button
                  className="rotate-button"
                  onClick={() => setRotation((r) => (r + 1) % 4)}
                >
                  <RotateCw size={16} />
                  Girar · {rotation * 90}°<kbd>Q</kbd>
                </button>
                <p className="shape-note">
                  A base acompanha a face apontada. Q gira sobre essa face sem
                  ocultar a prévia.
                </p>
              </div>
              <div className="module-panel">
                <div className="section-heading">MÓDULOS</div>
                <button
                  aria-label="Tração N20"
                  aria-pressed={shape === "traction" && tool === "add"}
                  className={
                    "module-choice " + (shape === "traction" ? "active" : "")
                  }
                  onClick={() => {
                    setShape("traction");
                    setTool("add");
                    setMoveSource(null);
                  }}
                >
                  <Cog size={32} />
                  <span>
                    <strong>Tração N20</strong>
                    <small>Corpo:1 + motor e roda</small>
                  </span>
                </button>
                <p className="shape-note">
                  Corpo imprimível: 15 × 15 × 25 mm. Motor e roda são apenas
                  visuais. Colocação em passos de 5 mm.
                </p>
                <p className="shape-note">
                  Use Mover para reposicionar o conjunto; Q gira. A base do
                  módulo fica 5 mm acima da grade para acomodar a roda.
                </p>
                <button
                  aria-label="Motor 32 mm com encoder"
                  aria-pressed={shape === "motor32" && tool === "add"}
                  className={
                    "module-choice " + (shape === "motor32" ? "active" : "")
                  }
                  onClick={() => {
                    setShape("motor32");
                    setTool("add");
                    setMoveSource(null);
                  }}
                >
                  <Cog size={32} />
                  <span>
                    <strong>Motor 32 mm com encoder</strong>
                    <small>Corpo1 · encaixes de 5 × 5 mm</small>
                  </span>
                </button>
                <p className="shape-note">
                  Encaixe o primeiro bloco na grade do Corpo1 e construa a
                  partir dele.
                </p>
                <button
                  aria-label="Controlador"
                  aria-pressed={shape === "controller" && tool === "add"}
                  className={
                    "module-choice " + (shape === "controller" ? "active" : "")
                  }
                  onClick={() => {
                    setShape("controller");
                    setTool("add");
                    setMoveSource(null);
                  }}
                >
                  <CircuitBoard size={32} />
                  <span>
                    <strong>Controlador</strong>
                    <small>Corpo6 · encaixes nas laterais</small>
                  </span>
                </button>
                <label className="visual-toggle">
                  <input
                    type="checkbox"
                    checked={showVisuals}
                    onChange={(e) => setShowVisuals(e.target.checked)}
                  />
                  Mostrar componentes de referência
                </label>
              </div>
              <div className="color-panel">
                <div className="section-heading">COR DOS BLOCOS</div>
                <div className="swatches">
                  {[
                    ["Azul", "#4381b6"],
                    ["Verde", "#24a887"],
                    ["Vermelho", "#e35d5b"],
                    ["Amarelo", "#edb83f"],
                    ["Laranja", "#ed873e"],
                    ["Roxo", "#9662cd"],
                    ["Branco", "#eef2f6"],
                    ["Grafite", "#394354"],
                  ].map(([name, value]) => (
                    <button
                      key={value}
                      aria-label={"Cor " + name}
                      aria-pressed={color === value}
                      title={name}
                      className={color === value ? "swatch active" : "swatch"}
                      style={{ backgroundColor: value }}
                      onClick={() => setColor(value)}
                    />
                  ))}
                </div>
                <label className="custom-color">
                  <input
                    aria-label="Cor personalizada"
                    type="color"
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                  />
                  <span>Personalizada</span>
                  <code>{color}</code>
                </label>
                <p className="shape-note">
                  Escolha uma cor para novos blocos ou use Pintar nos
                  existentes.
                </p>
              </div>
              <div className="control-guide">
                <div className="section-heading">CONTROLES</div>
                <p>
                  <MousePointer2 size={16} />
                  <span>
                    Clique esquerdo<strong>Construir / remover / pintar</strong>
                  </span>
                </p>
                <p>
                  <Move3D size={16} />
                  <span>
                    Arraste o botão direito<strong>Orbitar câmera</strong>
                  </span>
                </p>
                <p>
                  <Focus size={16} />
                  <span>
                    Arraste o botão central<strong>Deslocar câmera</strong>
                  </span>
                </p>
                <p>
                  <span className="wheel">↕</span>
                  <span>
                    Roda do mouse<strong>Aproximar / afastar</strong>
                  </span>
                </p>
                <div className="shortcut">
                  Ctrl + Z <span>Desfazer</span>
                  <br />
                  Ctrl + Shift + Z <span>Refazer</span>
                </div>
              </div>
            </aside>
            <Editor
              blocks={visibleBlocks}
              editable={!timelapse.playing}
              tool={tool}
              shape={shape}
              color={color}
              rotation={rotation}
              showVisuals={showVisuals}
              moveSource={moveSource}
              moveTarget={moveTarget}
              marked={timelapse.playing ? noMarks : report.marked}
              center={center}
              wheelLabels={wheelLabels}
              selectingMotor={panel === "motors"}
              selectedMotor={panel === "motors" ? selectedMotor : null}
              onSelectMotor={selectMotor}
              onEdit={edit}
            />
          </div>
          <div className="canvas-footer">
            <span>
              <span className="live-dot" />
              {storageStatus}
            </span>
            {(timelapse.recording || timelapse.playing) && (
              <span
                className="model-timelapse-status"
                role="status"
                data-recording={timelapse.recording}
              >
                {timelapse.recording
                  ? `Gravando · ${timelapse.recorded} ${timelapse.recorded === 1 ? "alteração" : "alterações"}`
                  : "Reproduzindo em loop"}
              </span>
            )}
            <span>Grade inteira · Y vertical</span>
          </div>
        </main>
        <aside
          id="model-inspector"
          className="inspector"
          data-expanded={panel === "inspector"}
        >
          <div className="section-heading">SUA CONSTRUÇÃO</div>
          <div className="block-count">
            <strong data-testid="block-count">
              {visibleBlocks.size.toLocaleString("pt-BR")}
            </strong>
            <span>blocos no projeto</span>
            {hasModules(visibleBlocks) && (
              <small className="module-count">
                {
                  [...visibleBlocks.values()].filter((b) => isModule(b.type))
                    .length
                }{" "}
                módulo(s) · corpos imprimíveis no STL
              </small>
            )}
          </div>
          <div className="dimensions">
            <h3>
              Dimensões totais <span>mm</span>
            </h3>
            {["Largura · X", "Altura · Y", "Profundidade · Z"].map(
              (label, i) => (
                <div key={label}>
                  <span>{label}</span>
                  <strong>{dimensions[i]}</strong>
                </div>
              ),
            )}
          </div>
          <div
            className={
              "validation " +
              (report.ok ? "valid" : blocks.size ? "invalid" : "")
            }
            hidden={timelapse.playing}
          >
            <div>
              {report.ok ? (
                <CheckCircle2 size={19} />
              ) : (
                <TriangleAlert size={19} />
              )}
              <strong>
                {report.ok
                  ? "Pronto para exportar"
                  : blocks.size
                    ? "Revise a construção"
                    : "Aguardando seus blocos"}
              </strong>
            </div>
            {report.ok ? (
              <p>
                {hasModules(blocks)
                  ? "Os corpos imprimíveis e os blocos formam uma peça."
                  : "Uma peça conectada. Superfície fechada e geometria válida."}
              </p>
            ) : (
              report.problems.map((p) => <p key={p}>{p}</p>)
            )}
            {report.marked.size > 0 && (
              <small>Blocos envolvidos destacados em coral.</small>
            )}
          </div>
          <div className="export-panel">
            <div className="section-heading">IMPRESSÃO 3D</div>
            <h2>Pronto para ganhar forma?</h2>
            <p>Exporte sua construção como uma única peça para impressão 3D.</p>
            <button
              className="export"
              onClick={stl}
              disabled={timelapse.playing || !report.ok}
            >
              <Download size={18} />
              Exportar STL
            </button>
            <small>
              Unidade: milímetros · Z vertical
              <br />
              Base em Z = 0 · Sem faces internas
              <br />
              Cores no projeto JSON · STL sem cores
            </small>
          </div>
        </aside>
      </div>
      {message && (
        <div className="notification" role="status">
          <span>{message}</span>
          <button onClick={() => setMessage("")} aria-label="Fechar mensagem">
            ×
          </button>
        </div>
      )}
    </div>
  );
}
function ShapeIcon({ shape }: { shape: Shape }) {
  return (
    <svg
      viewBox="0 0 40 34"
      width="40"
      height="34"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
    >
      {shape === "cube" ? (
        <>
          <path d="m20 2 15 8v16l-15 7-15-7V10Z" />
          <path d="m5 10 15 8 15-8M20 18v15" />
        </>
      ) : shape === "wedge" ? (
        <>
          <path d="m5 26 15 7 15-7-15-23Z" />
          <path d="M20 3v30M5 26l15-8 15 8" />
        </>
      ) : shape === "pyramid" ? (
        <>
          <path d="m20 2 15 23-15 8-15-8Z" />
          <path d="M20 2v31M5 25l15-7 15 7" />
        </>
      ) : (
        <>
          <path d="M7 30V3l27 27Z" />
          <path d="m7 3 12 18 15 9M19 21 7 30" />
        </>
      )}
    </svg>
  );
}
