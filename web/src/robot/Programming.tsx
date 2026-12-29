import { direct, supportsUsb } from "./Controller";
import { executeDirect } from "./executeDirect";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Bug,
  LocateFixed,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  Undo2,
} from "lucide-react";
import * as Blockly from "blockly/core";
import {
  blockTheme,
  demoProgram,
  initialPose,
  planProgram,
  toolbox,
  type RobotPose,
} from "./robotProgram";

import {
  advanceOdometry,
  localRobotBridge,
  robotJson,
  runRobot,
  watchRobot,
  type MotorReading,
  type RobotEvent,
  type RobotProfile,
} from "./robotDevice";

import type { ModelDrive } from "../modeling/modelDrive";
import { generateLua, type LuaPlan } from "./luaProgram";

const profileKey = "rdk-lite-robot-profile-v1";
const defaultProfile: RobotProfile = {
  track: 0,
  pwm: 40,
  wheels: [{ motor: 1 }, { motor: 2 }],
};

const storageKey = "rdk-lite-blocks-v1";
const functionsKey = "rdk-lite-functions-v1";
const luaKey = "rdk-lite-lua-v1";
const emptyProgram = { blocks: { languageVersion: 0, blocks: [] } };
type Point = Pick<RobotPose, "x" | "y">;
type EncoderSample = Extract<RobotEvent, { type: "counts" }>;
const online = "Encoders conectados";
const connecting = "Conectando ao robô via Wi-Fi…";
const localHubRequired = direct
  ? "Execução por Wi-Fi local"
  : supportsUsb
    ? "Executar abre a seleção USB. Para Wi-Fi, abra o IP da placa em Controlador."
    : "Para executar por Wi-Fi, abra o IP da placa em Controlador.";
const motorNumber = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 2,
});

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

export function Programming({ drive }: { drive: ModelDrive | null }) {
  const editor = useRef<HTMLDivElement>(null);
  const workspace = useRef<Blockly.WorkspaceSvg | null>(null);
  const functionEditor = useRef<HTMLDivElement>(null);
  const functionWorkspace = useRef<Blockly.WorkspaceSvg | null>(null);
  const [tab, setTab] = useState<"main" | "functions" | "lua">("main");
  const [lua, setLua] = useState(() => {
    try {
      return localStorage.getItem(luaKey) ?? "";
    } catch {
      return "";
    }
  });
  const [slots, setSlots] = useState(() =>
    Array.from({ length: 8 }, (_, i) => ({ slot: i + 1, name: "" })),
  );
  const [slot, setSlot] = useState(1);
  const [slotName, setSlotName] = useState("");
  const [libraryBusy, setLibraryBusy] = useState(false);
  const visibleWorkspace = tab === "main" ? workspace : functionWorkspace;
  const run = useRef<AbortController | null>(null);
  const tracking = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [status, setStatus] = useState("Pronto para executar");
  const [storageError, setStorageError] = useState("");
  const [runKey, setRunKey] = useState("");
  const [connection, setConnection] = useState(
    localRobotBridge() ? connecting : localHubRequired,
  );
  const [debugOpen, setDebugOpen] = useState(false);
  const [motorReadings, setMotorReadings] = useState<MotorReading[] | null>(
    null,
  );
  const [legacyProfile] = useState<RobotProfile>(() => {
    try {
      const stored = localStorage.getItem(profileKey);
      if (stored) {
        const { track, pwm, wheels } = JSON.parse(stored) as RobotProfile;
        if (Array.isArray(wheels) && wheels.length === 2)
          return {
            track,
            pwm,
            wheels: [{ motor: wheels[0].motor }, { motor: wheels[1].motor }],
          };
      }
    } catch {
      // Use the default profile if the stored version is unavailable.
    }
    return defaultProfile;
  });
  const profile = useMemo<RobotProfile>(
    () =>
      drive
        ? { track: drive.track, wheels: drive.wheels, pwm: legacyProfile.pwm }
        : legacyProfile,
    [drive, legacyProfile],
  );
  const encoder = useRef<{ cpr: number; previous?: EncoderSample }>({ cpr: 0 });
  const currentPose = useRef(initialPose);
  const [pose, setPose] = useState(initialPose);
  const [trail, setTrail] = useState<Point[]>([initialPose]);

  const draw = useCallback((next: RobotPose) => {
    const current = currentPose.current;
    if (next === current) return;
    if (next.x !== current.x || next.y !== current.y)
      setTrail((points) => [...points.slice(-1999), next]);
    currentPose.current = next;
    setPose(next);
  }, []);

  const receiveTelemetry = useCallback(
    (event: RobotEvent) => {
      const sample = encoder.current;
      if (event.type === "config" && event.cpr !== sample.cpr) {
        encoder.current = { cpr: event.cpr };
      }
      if (event.type === "motors") {
        setMotorReadings(event.motors);
        setConnection(online);
      }
      if (event.type === "counts") {
        const previous = sample.previous;
        sample.previous = event;
        const restarted =
          event.timestamp !== undefined &&
          previous?.timestamp !== undefined &&
          event.timestamp < previous.timestamp;
        if (previous && sample.cpr && !restarted && !drive?.problem)
          draw(
            advanceOdometry(
              currentPose.current,
              previous.counts,
              event.counts,
              profile,
              sample.cpr,
            ),
          );
      }
    },
    [draw, drive?.problem, profile],
  );

  useEffect(() => {
    if (running || !localRobotBridge()) return;
    const controller = new AbortController();
    tracking.current = controller;
    const { signal } = controller;
    setConnection(connecting);
    void (async () => {
      while (!signal.aborted) {
        try {
          await watchRobot(signal, (event) => {
            if (!signal.aborted) receiveTelemetry(event);
          });
        } catch (error) {
          if (signal.aborted) return;
          setConnection(`Reconectando ao robô… ${(error as Error).message}`);
        }
        if (!signal.aborted) await delay(1500, signal);
      }
    })();
    return () => {
      controller.abort();
      if (tracking.current === controller) tracking.current = null;
    };
  }, [receiveTelemetry, running]);

  useEffect(() => {
    const mount = (
      element: HTMLDivElement,
      target: typeof workspace,
      key: string,
      fallback: typeof demoProgram,
    ) => {
      const space = Blockly.inject(element, {
        toolbox: toolbox(key === functionsKey),
        theme: blockTheme,
        renderer: "zelos",
        sounds: false,
        media: "about:blank#",
        comments: false,
        trashcan: false,
        grid: { spacing: 22, length: 3, colour: "#c0cde0", snap: false },
        move: { scrollbars: true, drag: true, wheel: true },
        zoom: { wheel: false, startScale: 0.88, minScale: 0.4, maxScale: 1.6 },
      });
      target.current = space;
      try {
        const draft = localStorage.getItem(key);
        Blockly.serialization.workspaces.load(
          draft ? JSON.parse(draft) : fallback,
          space,
        );
      } catch {
        setStorageError("Não foi possível recuperar o rascunho local.");
        Blockly.serialization.workspaces.load(fallback, space);
      }
      space.clearUndo();

      const save = (event: Blockly.Events.Abstract) => {
        if (event.type === Blockly.Events.SELECTED) {
          const selected = Blockly.common.getSelected();
          setSelectedId(
            selected instanceof Blockly.BlockSvg &&
              selected.workspace === space &&
              selected.isDeletable()
              ? selected.id
              : null,
          );
        }
        if (
          ![
            Blockly.Events.BLOCK_CREATE,
            Blockly.Events.BLOCK_DELETE,
            Blockly.Events.BLOCK_CHANGE,
            Blockly.Events.BLOCK_MOVE,
          ].some((type) => type === event.type)
        )
          return;
        try {
          localStorage.setItem(
            key,
            JSON.stringify(Blockly.serialization.workspaces.save(space)),
          );
          setStorageError("");
        } catch {
          setStorageError(
            "Não foi possível salvar o programa neste navegador.",
          );
        }
      };
      space.addChangeListener(save);
      const resize = new ResizeObserver(() => Blockly.svgResize(space));
      resize.observe(element);
      return () => {
        resize.disconnect();
        space.dispose();
        target.current = null;
      };
    };
    const disposeMain = mount(
      editor.current!,
      workspace,
      storageKey,
      demoProgram,
    );
    const disposeFunctions = mount(
      functionEditor.current!,
      functionWorkspace,
      functionsKey,
      emptyProgram,
    );
    return () => {
      run.current?.abort();
      run.current = null;
      disposeMain();
      disposeFunctions();
    };
  }, []);

  useEffect(() => {
    const space = visibleWorkspace.current;
    if (space) Blockly.svgResize(space);
  }, [visibleWorkspace]);

  const deleteSelected = () => {
    const block =
      selectedId && visibleWorkspace.current?.getBlockById(selectedId);
    if (block && block.isDeletable()) {
      block.dispose(true);
      setSelectedId(null);
    }
  };

  const resetArena = () => {
    currentPose.current = { ...initialPose, light: currentPose.current.light };
    setPose(currentPose.current);
    setTrail([initialPose]);
  };

  function changeLua(source: string) {
    setLua(source);
    try {
      localStorage.setItem(luaKey, source);
    } catch {
      setStorageError(
        "Não foi possível salvar o rascunho Lua neste navegador.",
      );
    }
  }

  function compileBlocks() {
    const space = workspace.current;
    if (!space) throw Error("Área de blocos indisponível.");
    const steps = planProgram(space, functionWorkspace.current ?? undefined);
    if (
      drive?.problem &&
      steps.some((step) => step.kind === "move" || step.kind === "turn")
    )
      throw Error(drive.problem);
    return generateLua(steps, profile);
  }

  async function managePrograms(action: "list" | "save" | "load" | "delete") {
    setLibraryBusy(true);
    try {
      if (action === "load") {
        const { script } = await robotJson<{ script: string }>("library", {
          action,
          slot,
        });
        changeLua(script);
        setStatus("Programa Lua carregado da placa.");
      } else if (action === "save") {
        await robotJson("library", {
          action,
          slot,
          name: slotName,
          script: lua,
        });
        setSlots((items) =>
          items.map((item) =>
            item.slot === slot ? { slot, name: slotName.trim() } : item,
          ),
        );
        setStatus("Programa Lua gravado no ESP32.");
      } else if (action === "delete") {
        await robotJson("library", { action, slot });
        setSlots((items) =>
          items.map((item) => (item.slot === slot ? { slot, name: "" } : item)),
        );
        setSlotName("");
        setStatus("Programa excluído da placa.");
      } else {
        const result = await robotJson<{ slots: typeof slots }>("library", {
          action,
        });
        setSlots(result.slots);
        setSlotName(
          result.slots.find((item) => item.slot === slot)?.name ?? "",
        );
      }
    } catch (error) {
      setStatus((error as Error).message);
    } finally {
      setLibraryBusy(false);
    }
  }

  const loadExample = () => {
    const space = workspace.current;
    if (
      !space ||
      !window.confirm("Substituir o código principal pelo exemplo?")
    )
      return;
    Blockly.serialization.workspaces.load(demoProgram, space);
    space.clearUndo();
    space.scrollCenter();
    setTab("main");
  };

  const execute = async (savedSlot?: number) => {
    const space = workspace.current;
    if (!space || run.current) return;
    let plan: LuaPlan;
    try {
      plan =
        savedSlot !== undefined
          ? { slot: savedSlot }
          : tab === "lua"
            ? { script: lua }
            : compileBlocks();
      if ("script" in plan && !plan.script.trim())
        throw Error("Digite um programa Lua.");
    } catch (error) {
      setStatus((error as Error).message);
      return;
    }
    const controller = new AbortController();
    run.current = controller;
    tracking.current?.abort();
    setRunning(true);
    setStatus("Executando…");
    let activeBlock: Blockly.BlockSvg | null = null;
    const highlight = (id: string) => {
      if (activeBlock)
        activeBlock.workspace.highlightBlock(activeBlock.id, false);
      const functions = functionWorkspace.current;
      activeBlock =
        space.getBlockById(id) ?? functions?.getBlockById(id) ?? null;
      if (activeBlock) activeBlock.workspace.highlightBlock(id, true);
    };
    let outcome = "";
    try {
      const receive = (event: RobotEvent) => {
        if (controller.signal.aborted) return;
        if (event.type === "block") highlight(event.id);
        if (event.type === "light")
          draw({ ...currentPose.current, light: event.value });
        receiveTelemetry(event);
      };
      if (localRobotBridge()) await runRobot(plan, controller.signal, receive);
      else await executeDirect(plan, controller.signal, receive, runKey.trim());
      outcome = "Programa concluído no robô";
    } catch (error) {
      outcome = (error as Error).message;
    } finally {
      if (run.current === controller) {
        highlight("");
        run.current = null;
        setRunning(false);
        setStatus(
          controller.signal.aborted ? "Execução interrompida" : outcome,
        );
      }
    }
  };

  return (
    <main className="hub-program">
      <div className="program-heading">
        <div>
          <h1>Programação em blocos e Lua</h1>
          <p>Programe o robô em blocos ou edite o código Lua.</p>
        </div>
        <div className="program-actions">
          <button
            className="hub-button"
            onClick={loadExample}
            disabled={running || tab === "lua"}
          >
            <RotateCcw size={17} /> Restaurar exemplo
          </button>
          {running ? (
            <button
              className="hub-button hub-stop"
              onClick={() => {
                setStatus("Solicitando parada…");
                if (!localRobotBridge()) {
                  run.current?.abort();
                  return;
                }
                void fetch("/api/rdk/stop", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: "{}",
                })
                  .then((reply) => {
                    if (!reply.ok) setStatus("Parada sem confirmação.");
                  })
                  .catch(() => setStatus("Parada sem confirmação."));
              }}
            >
              <Square size={16} /> Parar
            </button>
          ) : (
            <button
              className="hub-button hub-primary"
              onClick={() => void execute()}
              disabled={
                (!localRobotBridge() && !direct && !supportsUsb) || libraryBusy
              }
            >
              <Play size={17} /> Executar
            </button>
          )}
        </div>
      </div>
      <div className="program-target">
        <span role="status">{connection}</span>
        {direct && (
          <label>
            Chave de execução{" "}
            <input
              type="password"
              autoComplete="off"
              placeholder="Obtida via USB"
              disabled={running}
              value={runKey}
              onChange={(e) => setRunKey(e.target.value)}
            />
          </label>
        )}
        <button
          type="button"
          className="hub-button"
          aria-expanded={debugOpen}
          aria-controls="program-debug"
          onClick={() => setDebugOpen((open) => !open)}
        >
          <Bug size={17} aria-hidden="true" /> Debug
        </button>
      </div>
      {drive && (
        <p className="program-drive-summary">
          {drive.problem ? (
            <>
              {drive.problem} <a href="#modelagem">Configurar motores</a>
            </>
          ) : (
            <>
              Odometria do modelo ·{" "}
              {drive.track.toLocaleString("pt-BR", {
                maximumFractionDigits: 2,
              })}{" "}
              cm entre rodas ·{" "}
              {drive.wheels
                .filter(({ side }) => side === "left")
                .map(({ motor }) => "M" + motor)
                .join(", ")}{" "}
              à esquerda ·{" "}
              {drive.wheels
                .filter(({ side }) => side === "right")
                .map(({ motor }) => "M" + motor)
                .join(", ")}{" "}
              à direita
            </>
          )}
        </p>
      )}
      <section
        className="program-panel program-debug"
        id="program-debug"
        aria-labelledby="program-debug-heading"
        hidden={!debugOpen}
      >
        <h2 id="program-debug-heading">Telemetria dos motores</h2>
        <p>
          {connection === online
            ? "Leituras ao vivo"
            : motorReadings
              ? "Última leitura recebida"
              : "Aguardando telemetria do ESP32…"}
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">Motor</th>
              <th scope="col">Velocidade (RPM)</th>
              <th scope="col">Posição (°)</th>
            </tr>
          </thead>
          <tbody>
            {[1, 2, 3, 4].map((motor) => {
              const reading = motorReadings?.[motor - 1];
              return (
                <tr key={motor}>
                  <th scope="row">M{motor}</th>
                  <td>{reading ? motorNumber.format(reading.rpm) : "—"}</td>
                  <td>{reading ? motorNumber.format(reading.degrees) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <div className="program-layout">
        <section className="program-panel" aria-labelledby="editor-heading">
          <div className="program-panel-heading">
            <h2 id="editor-heading">
              {tab === "lua" ? "Editor Lua" : "Área de blocos"}
            </h2>
            <div className="program-tools" hidden={tab === "lua"}>
              <button
                aria-label="Desfazer alteração"
                title="Desfazer alteração"
                disabled={running}
                onClick={() => visibleWorkspace.current?.undo(false)}
              >
                <Undo2 size={17} />
              </button>
              <button
                aria-label="Excluir bloco selecionado"
                title="Excluir bloco selecionado"
                disabled={running || !selectedId}
                onPointerDown={(event) => event.preventDefault()}
                onClick={deleteSelected}
              >
                <Trash2 size={17} />
              </button>
              <button
                aria-label="Diminuir zoom"
                title="Diminuir zoom"
                onClick={() => visibleWorkspace.current?.zoomCenter(-1)}
              >
                <Minus size={17} />
              </button>
              <button
                aria-label="Aumentar zoom"
                title="Aumentar zoom"
                onClick={() => visibleWorkspace.current?.zoomCenter(1)}
              >
                <Plus size={17} />
              </button>
              <button
                aria-label="Centralizar blocos"
                title="Centralizar blocos"
                onClick={() => visibleWorkspace.current?.scrollCenter()}
              >
                <LocateFixed size={17} />
              </button>
            </div>
          </div>
          <div className="program-tabs" aria-label="Área de edição">
            {(["main", "functions", "lua"] as const).map((item) => (
              <button
                key={item}
                className="hub-button"
                aria-pressed={tab === item}
                onClick={() => {
                  setTab(item);
                  setSelectedId(null);
                  if (item === "lua" && !lua && !running) {
                    try {
                      changeLua(compileBlocks().script);
                    } catch (error) {
                      setStatus((error as Error).message);
                    }
                  }
                }}
              >
                {item === "main"
                  ? "Código principal"
                  : item === "functions"
                    ? "Funções"
                    : "Código Lua"}
              </button>
            ))}
          </div>
          {tab === "functions" && (
            <p className="program-function-help">
              Arraste “Definir função”, dê um nome e encaixe os comandos. Use
              “Chamar função” com o mesmo nome.
            </p>
          )}
          <div
            className="program-workspace"
            ref={editor}
            hidden={tab !== "main"}
          />
          <div
            className="program-workspace"
            ref={functionEditor}
            hidden={tab !== "functions"}
          />
          {tab === "lua" && (
            <div className="lua-editor">
              <div className="program-actions">
                <button
                  className="hub-button"
                  disabled={running || libraryBusy}
                  onClick={() => {
                    if (
                      lua &&
                      !window.confirm(
                        "Substituir o código Lua pelos blocos atuais?",
                      )
                    )
                      return;
                    try {
                      changeLua(compileBlocks().script);
                      setStatus("Código Lua gerado.");
                    } catch (error) {
                      setStatus((error as Error).message);
                    }
                  }}
                >
                  Gerar dos blocos
                </button>
                <small>
                  {new TextEncoder().encode(lua).length} / 16.384 bytes
                </small>
              </div>
              <textarea
                aria-label="Código Lua do robô"
                spellCheck={false}
                value={lua}
                disabled={running || libraryBusy}
                onChange={(event) => changeLua(event.target.value)}
              />
              <fieldset
                disabled={running || libraryBusy || !localRobotBridge()}
              >
                <legend>Programas na memória do ESP32</legend>
                <div className="lua-library">
                  <label>
                    Espaço
                    <select
                      aria-label="Espaço na placa"
                      value={slot}
                      onChange={(event) => {
                        const selected = Number(event.target.value);
                        setSlot(selected);
                        setSlotName(
                          slots.find((item) => item.slot === selected)?.name ??
                            "",
                        );
                      }}
                    >
                      {slots.map(({ slot: index, name }) => (
                        <option key={index} value={index}>
                          {index} · {name || "Sem nome"}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Nome do programa
                    <input
                      maxLength={32}
                      value={slotName}
                      onChange={(event) => setSlotName(event.target.value)}
                    />
                  </label>
                </div>
                <div className="program-actions">
                  <button
                    className="hub-button"
                    onClick={() => void managePrograms("list")}
                  >
                    Atualizar lista
                  </button>
                  <button
                    className="hub-button"
                    onClick={() => void managePrograms("load")}
                  >
                    Carregar
                  </button>
                  <button
                    className="hub-button"
                    disabled={!lua.trim() || !slotName.trim()}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Gravar o código no espaço ${slot}? Isso substitui o conteúdo desse espaço.`,
                        )
                      )
                        void managePrograms("save");
                    }}
                  >
                    Gravar na placa
                  </button>
                  <button
                    className="hub-button"
                    onClick={() => void execute(slot)}
                  >
                    Executar salvo
                  </button>
                  <button
                    className="hub-button"
                    onClick={() => {
                      if (
                        window.confirm(`Excluir o programa do espaço ${slot}?`)
                      )
                        void managePrograms("delete");
                    }}
                  >
                    Excluir
                  </button>
                </div>
              </fieldset>
            </div>
          )}
          <p className="program-footer" role="status">
            {storageError || "Salvamento automático neste navegador"}
          </p>
        </section>
        <section
          className="program-panel program-preview"
          aria-labelledby="arena-heading"
        >
          <div className="program-panel-heading">
            <h2 id="arena-heading">
              <Bot size={19} /> Trajetória pelos encoders
            </h2>
          </div>
          <div className="program-preview-body">
            {motorReadings && !drive?.problem && (
              <RobotArena pose={pose} trail={trail} />
            )}
            {motorReadings && !drive?.problem && (
              <dl
                className="program-odometry"
                aria-label="Posição estimada do robô"
              >
                <div>
                  <dt>X lateral</dt>
                  <dd>{motorNumber.format(pose.x - initialPose.x)} cm</dd>
                </div>
                <div>
                  <dt>Y avanço</dt>
                  <dd>{motorNumber.format(initialPose.y - pose.y)} cm</dd>
                </div>
                <div>
                  <dt>Orientação</dt>
                  <dd>{motorNumber.format(pose.heading)}°</dd>
                </div>
              </dl>
            )}
            <p className="program-status" role="status">
              {status}
            </p>
            <button
              className="hub-button"
              onClick={resetArena}
              disabled={!motorReadings || !!drive?.problem}
            >
              <RotateCcw size={16} /> Reiniciar pista
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}

function RobotArena({ pose, trail }: { pose: RobotPose; trail: Point[] }) {
  const points = [pose, ...trail];
  const x = Math.min(0, ...points.map((p) => p.x - 25));
  const y = Math.min(0, ...points.map((p) => p.y - 25));
  const width = Math.max(320, ...points.map((p) => p.x + 25)) - x;
  const height = Math.max(220, ...points.map((p) => p.y + 25)) - y;
  return (
    <svg
      className="robot-arena"
      viewBox={`${x} ${y} ${width} ${height}`}
      role="img"
      aria-label="Robô e trajetória medida pelos encoders"
    >
      <defs>
        <pattern
          id="arena-grid"
          width="20"
          height="20"
          patternUnits="userSpaceOnUse"
        >
          <path d="M 20 0 H 0 V 20" fill="none" stroke="#1f3c57" />
        </pattern>
      </defs>
      <rect x={x} y={y} width={width} height={height} fill="url(#arena-grid)" />
      <rect
        x="12"
        y="12"
        width="296"
        height="196"
        rx="10"
        fill="none"
        stroke="#3c5d76"
        strokeDasharray="5 5"
      />
      <circle cx={initialPose.x} cy={initialPose.y} r="4" fill="#80a4bb" />
      <polyline
        points={trail.map(({ x, y }) => `${x},${y}`).join(" ")}
        fill="none"
        stroke="#55d8e3"
        strokeWidth="2"
        strokeDasharray="4 4"
      />
      <g
        className={
          trail.length === 1 && pose === initialPose ? "" : "arena-robot"
        }
        style={{
          transform: `translate(${pose.x}px, ${pose.y}px) rotate(${pose.heading}deg)`,
        }}
      >
        <rect x="-18" y="-9" width="7" height="23" rx="3" fill="#517294" />
        <rect x="11" y="-9" width="7" height="23" rx="3" fill="#517294" />
        <rect
          x="-13"
          y="-15"
          width="26"
          height="32"
          rx="6"
          fill="#2464ad"
          stroke="#7fd8f9"
          strokeWidth="1.5"
        />
        <path
          d="M -5 -5 L 0 -10 L 5 -5"
          fill="none"
          stroke="#e7f5ff"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle
          cx="0"
          cy="6"
          r="4"
          fill={pose.light === "off" ? "#405779" : pose.light}
        />
      </g>
    </svg>
  );
}
