import { useEffect, useRef, useState } from "react";
import { connectUsb, supportsUsb } from "./Controller";
import { localRobotBridge, robotJson } from "./robotDevice";

type Link = {
  request(command: string): Promise<string>;
  close(): Promise<void>;
};
type Sample = {
  time: number;
  reference: number;
  rpm: number;
  degrees: number;
  pwm: number;
  counts: number;
};
type Mode = "rpm" | "degrees" | "pwm";
const fields = [
  [0, "Contagens ×4 por volta", 1],
  [1, "Filtro (Hz)", 0.1],
  [2, "Limite de PWM (%)", 1],
  [5, "Velocidade Kp", 0.01],
  [6, "Velocidade Ki", 0.01],
  [7, "Velocidade Kd", 0.01],
  [8, "Posição Kp", 0.01],
  [9, "Posição Ki", 0.01],
  [10, "Posição Kd", 0.01],
  [15, "Janela integral de posição (°)", 0.1],
] as const;
const m1Fields = [
  ["Corte do filtro M1 (Hz)", 0.1],
  ["Janela do encoder M1 (ms)", 2],
  ["M1 Kp de velocidade", 0.001],
  ["M1 Ki de velocidade", 0.001],
  ["M1 Kd de velocidade", 0.001],
  ["M1 Kp de posição", 0.001],
  ["M1 Ki de posição", 0.001],
  ["M1 Kd de posição", 0.001],
] as const;
const fmt = (value: number) =>
  value.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

function parseConfig(reply: string) {
  const [type, ...config] = reply.split(",");
  if (
    type !== "CFG4" ||
    config.length !== 16 ||
    config.some((v) => !Number.isFinite(Number(v)))
  )
    throw Error("Configuração inválida recebida da placa.");
  return config;
}

function Chart({ samples, mode }: { samples: Sample[]; mode: Mode }) {
  if (!samples.length) return null;
  const since = samples.at(-1)!.time - 20000;
  const data = samples.filter(({ time }) => time >= since);
  const actual = data.map((reading) => reading[mode]);
  const target = data.map(({ reference, pwm }) =>
    mode === "pwm" ? pwm : reference,
  );
  const low = Math.min(-1, ...actual, ...target);
  const high = Math.max(1, ...actual, ...target);
  const points = (values: number[]) =>
    values
      .map(
        (value, i) =>
          `${10 + ((data[i].time - since) * 580) / 20000},${10 + ((high - value) * 140) / (high - low)}`,
      )
      .join(" ");
  return (
    <figure className="tuning-chart">
      <svg
        viewBox="0 0 600 160"
        role="img"
        aria-label="Histórico de velocidade, posição ou PWM"
      >
        <path d="M10 10H590 M10 80H590 M10 150H590" stroke="#cbd8e5" />
        {mode !== "pwm" && (
          <polyline
            points={points(target)}
            fill="none"
            stroke="#aa6421"
            strokeDasharray="4 4"
            strokeWidth="2"
          />
        )}
        <polyline
          points={points(actual)}
          fill="none"
          stroke="#177b80"
          strokeWidth="2"
        />
      </svg>
      <figcaption>
        Últimos 20 s · medição em verde
        {mode !== "pwm" && " · referência tracejada"}
      </figcaption>
    </figure>
  );
}

export function MotorTuning() {
  const link = useRef<Link | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const mounted = useRef(false);
  const [transport, setTransport] = useState("");
  const [busy, setBusy] = useState(false);
  const [config, setConfig] = useState<string[]>([]);
  const [m1, setM1] = useState<{ enabled: boolean; values: string[] }>();
  const [rate, setRate] = useState("");
  const [motor, setMotor] = useState(1);
  const [mode, setMode] = useState<Mode>("rpm");
  const [reference, setReference] = useState("0");
  const [message, setMessage] = useState("");
  const [samples, setSamples] = useState<Sample[]>([]);
  const [consoleText, setConsoleText] = useState("");
  const [log, setLog] = useState<string[]>([]);
  const [calibration, setCalibration] = useState<{
    motor: number;
    count: number;
  } | null>(null);
  const [turns, setTurns] = useState("1");
  const latest = samples.at(-1);

  function send(device: Link, command: string) {
    const response = queue.current.then(async () => {
      const reply = await device.request(command);
      if (reply.startsWith("ERR")) throw Error(reply);
      return reply;
    });
    queue.current = response.catch(() => {});
    return response;
  }

  async function disconnect() {
    const device = link.current;
    link.current = null;
    if (device) {
      await send(device, "TUNE STOP").catch(() => {});
      await device.close().catch(() => {});
    }
    if (mounted.current) {
      setTransport("");
      setCalibration(null);
      setM1(undefined);
      setRate("");
    }
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void disconnect();
    };
  }, []);

  async function action(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function connect(connection: "usb" | "wifi") {
    let device: Link;
    if (connection === "usb") {
      device = await connectUsb();
    } else {
      const { token } = await robotJson<{ token: number }>("tuning", {
        action: "open",
      });
      device = {
        request: async (command) =>
          (
            await robotJson<{ reply: string }>("tuning", {
              action: "request",
              token,
              command,
            })
          ).reply,
        close: async () => {
          await robotJson("tuning", { action: "close", token });
        },
      };
    }
    try {
      const settings = parseConfig(await send(device, "TUNE GETCFG4"));
      const [profile, timing] = await Promise.all([
        send(device, "TUNE M1").catch(() => ""),
        send(device, "SYS RATE").catch(() => ""),
      ]);
      if (!mounted.current) {
        await device.close();
        return;
      }
      link.current = device;
      setConfig(settings);
      readM1(profile);
      if (/^RATE,(100|125|250|500),500$/.test(timing))
        setRate(timing.split(",")[1]);
      setSamples([]);
      setTransport(connection);
      setMessage("Controle conectado.");
    } catch (error) {
      await device.close().catch(() => {});
      throw error;
    }
  }

  function readM1(reply: string) {
    const [type, enabled, ...values] = reply.split(",");
    if (
      type === "M1PID" &&
      values.length === m1Fields.length &&
      values.every((v) => Number.isFinite(Number(v)))
    )
      setM1({ enabled: enabled === "1", values });
  }

  function applyM1(useGeneral = false) {
    void action(async () => {
      const device = link.current;
      if (!device || !m1) return;
      await send(
        device,
        "TUNE M1 " + (useGeneral ? "GENERAL" : m1.values.join(" ")),
      );
      readM1(await send(device, "TUNE M1"));
      setMessage(
        useGeneral ? "M1 usa o perfil geral." : "Perfil do M1 aplicado.",
      );
    });
  }

  useEffect(() => {
    const device = link.current;
    if (!transport || !device) return;
    let cancelled = false;
    let timer = 0;
    const poll = async () => {
      try {
        const [type, channel, ...values] = (
          await send(device, `TUNE POLL ${motor}`)
        ).split(",");
        if (
          type !== "S1" ||
          Number(channel) !== motor ||
          values.length !== 8 ||
          values.some((value) => !Number.isFinite(Number(value)))
        )
          throw Error("O ESP32 devolveu uma leitura de motor inválida.");
        const [time, , reference, rpm, degrees, pwm, counts] =
          values.map(Number);
        if (!cancelled) {
          setSamples((current) => [
            ...current.filter((item) => item.time >= time - 20000).slice(-200),
            { time, reference, rpm, degrees, pwm, counts },
          ]);
          timer = window.setTimeout(poll, 110);
        }
      } catch (error) {
        if (!cancelled) {
          setMessage((error as Error).message);
          void disconnect();
        }
      }
    };
    void poll();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape")
        void send(device, "TUNE STOP").catch((error) =>
          setMessage(error.message),
        );
    };
    window.addEventListener("keydown", escape);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("keydown", escape);
    };
  }, [motor, transport]);

  const command = (cmd: string, success: string) =>
    void action(async () => {
      if (!link.current) return;
      await send(link.current, cmd);
      setMessage(success);
    });
  const setField = (index: number, value: string) =>
    setConfig((values) =>
      values.map((current, i) => (i === index ? value : current)),
    );
  const toggleBit = (index: number, axis: number) =>
    setField(index, String(Number(config[index]) ^ (1 << axis)));
  const testMotor = () =>
    void action(async () => {
      const device = link.current;
      const value = Number(reference);
      if (!device || !reference.trim() || !Number.isFinite(value))
        throw Error("Informe uma referência válida.");
      if (mode === "pwm" && (!Number.isInteger(value) || Math.abs(value) > 100))
        throw Error("O PWM deve ser inteiro, entre -100% e 100%.");
      if (mode === "rpm" && motor === 1 && Math.abs(value) > 750)
        throw Error("O M1 aceita referências entre −750 e 750 RPM.");
      const axes = Array.from({ length: 4 }, (_, i) =>
        i + 1 === motor ? `3 ${value}` : "-1 0",
      );
      await send(device, "TUNE STOP");
      const output =
        mode === "pwm"
          ? `DEMO BATCH ${axes.join(" ")}`
          : `TUNE RUN ${motor} ${mode === "rpm" ? 1 : 2} ${value.toFixed(4)}`;
      await send(device, output);
      setMessage(`Referência enviada a M${motor}.`);
    });

  const calibrate = () =>
    void action(async () => {
      const device = link.current;
      if (!device) return;
      const rotation = Number(turns);
      if (!Number.isInteger(rotation) || rotation < 1)
        throw Error("Informe quantas voltas completas dará.");
      await send(device, "TUNE STOP");
      const values = (await send(device, "GET ENCODERS")).split(",");
      const count = Number(values[motor]);
      if (values[0] !== "ENC" || !Number.isSafeInteger(count))
        throw Error("Contagem inválida do encoder.");
      if (!calibration) {
        setCalibration({ motor, count });
        setMessage(`Gire M${motor} à mão por ${rotation} volta(s) completas.`);
      } else {
        const cpr = Math.round(Math.abs(count - calibration.count) / rotation);
        if (!cpr)
          throw Error(
            "O encoder não registrou uma volta. Confira o canal e a ligação.",
          );
        setField(0, String(cpr));
        setCalibration(null);
        setMessage(
          `${cpr} contagens por volta. Use Aplicar para testar a calibração.`,
        );
      }
    });

  return (
    <main className="hub-program tuning-page">
      <h1>Ajuste de motores</h1>
      <div className="program-actions">
        {!transport ? (
          <>
            <button
              className="hub-button hub-primary"
              disabled={busy || !localRobotBridge()}
              onClick={() => void action(() => connect("wifi"))}
            >
              Conectar por Wi-Fi
            </button>
            <button
              className="hub-button"
              disabled={busy || !supportsUsb}
              onClick={() => void action(() => connect("usb"))}
            >
              Conectar por USB
            </button>
          </>
        ) : (
          <button
            className="hub-button"
            onClick={() => void action(disconnect)}
          >
            Desconectar
          </button>
        )}
      </div>
      <p role="status">{message}</p>
      {transport && (
        <div className="tuning-layout">
          <section
            className="program-panel tuning-card"
            aria-label="Ensaio de motor"
          >
            <h2>Ensaio de motor</h2>
            <div className="tuning-fields">
              <label>
                Motor
                <select
                  aria-label="Motor"
                  value={motor}
                  disabled={busy || !!calibration}
                  onChange={(event) => {
                    command("TUNE STOP", "");
                    setMotor(Number(event.target.value));
                    setSamples([]);
                  }}
                >
                  {[1, 2, 3, 4].map((axis) => (
                    <option key={axis} value={axis}>
                      M{axis}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Modo
                <select
                  aria-label="Modo"
                  value={mode}
                  disabled={busy || !!calibration}
                  onChange={(event) => {
                    command("TUNE STOP", "");
                    setMode(event.target.value as Mode);
                    setReference("0");
                    setSamples([]);
                  }}
                >
                  <option value="rpm">Velocidade (RPM)</option>
                  <option value="degrees">Posição (°)</option>
                  <option value="pwm">PWM direto (%)</option>
                </select>
              </label>
              <label>
                Referência
                <input
                  type="number"
                  min={motor === 1 && mode === "rpm" ? -750 : undefined}
                  max={motor === 1 && mode === "rpm" ? 750 : undefined}
                  step={mode === "pwm" ? 1 : "any"}
                  value={reference}
                  disabled={busy || !!calibration}
                  onChange={(event) => setReference(event.target.value)}
                />
              </label>
            </div>
            <div className="program-actions">
              <button
                className="hub-button hub-primary"
                disabled={busy || !!calibration}
                onClick={testMotor}
              >
                Enviar referência
              </button>
              <button
                className="hub-button hub-stop"
                onClick={() => command("TUNE STOP", "Motores parados.")}
              >
                Parar
              </button>
              <button
                className="hub-button"
                disabled={busy || !!calibration}
                onClick={() => command(`TUNE ZERO ${motor}`, "Posição zerada.")}
              >
                Zerar posição
              </button>
            </div>
            {latest && (
              <dl className="program-odometry">
                <div>
                  <dt>Velocidade</dt>
                  <dd>{fmt(latest.rpm)} RPM</dd>
                </div>
                <div>
                  <dt>Posição</dt>
                  <dd>{fmt(latest.degrees)}°</dd>
                </div>
                <div>
                  <dt>PWM</dt>
                  <dd>{fmt(latest.pwm)}%</dd>
                </div>
                <div>
                  <dt>Contagens</dt>
                  <dd>{fmt(latest.counts)}</dd>
                </div>
              </dl>
            )}
            <Chart samples={samples} mode={mode} />
            <fieldset className="tuning-fields">
              <legend>Medir pulsos por volta</legend>
              <label>
                Voltas completas
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={turns}
                  disabled={busy || !!calibration}
                  onChange={(event) => setTurns(event.target.value)}
                />
              </label>
              <button
                className="hub-button"
                disabled={busy}
                onClick={calibrate}
              >
                {calibration ? "Concluir medição" : "Iniciar medição"}
              </button>
              {calibration && (
                <button
                  className="hub-button"
                  disabled={busy}
                  onClick={() => setCalibration(null)}
                >
                  Cancelar medição
                </button>
              )}
            </fieldset>
          </section>
          <section
            className="program-panel tuning-card"
            aria-label="Configuração dos motores"
          >
            <h2>Calibração e PID</h2>
            {rate && (
              <div className="tuning-fields">
                <label>
                  Frequência do controle
                  <select
                    aria-label="Frequência do controle"
                    value={rate}
                    disabled={busy}
                    onChange={(event) => {
                      const next = event.target.value;
                      void action(async () => {
                        const device = link.current;
                        if (!device) return;
                        await send(device, "SYS RATE " + next);
                        setRate(next);
                        setMessage(`Controle ajustado para ${next} Hz.`);
                      });
                    }}
                  >
                    {[100, 125, 250, 500].map((hz) => (
                      <option value={hz} key={hz}>
                        {hz} Hz
                      </option>
                    ))}
                  </select>
                </label>
                <p>Encoders amostrados a 500 Hz.</p>
              </div>
            )}
            <div className="tuning-fields">
              {fields.map(([i, label, step]) => (
                <label key={i}>
                  {label}
                  <input
                    type="number"
                    step={step}
                    value={config[i]}
                    onChange={(event) => setField(i, event.target.value)}
                  />
                </label>
              ))}
            </div>
            <table className="tuning-motors">
              <thead>
                <tr>
                  <th>Canal</th>
                  <th>Inverter encoder</th>
                  <th>Inverter direção</th>
                  <th>Zona morta (%)</th>
                </tr>
              </thead>
              <tbody>
                {[0, 1, 2, 3].map((axis) => (
                  <tr key={axis}>
                    <th scope="row">M{axis + 1}</th>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Inverter encoder M${axis + 1}`}
                        checked={Boolean(Number(config[3]) & (1 << axis))}
                        onChange={() => toggleBit(3, axis)}
                      />
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Inverter direção M${axis + 1}`}
                        checked={Boolean(Number(config[4]) & (1 << axis))}
                        onChange={() => toggleBit(4, axis)}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        aria-label={`Zona morta M${axis + 1}`}
                        value={config[11 + axis]}
                        onChange={(event) =>
                          setField(11 + axis, event.target.value)
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="program-actions">
              <button
                className="hub-button hub-primary"
                disabled={busy || config.some((value) => !value.trim())}
                onClick={() =>
                  command(
                    "TUNE CFG4 " + config.join(" "),
                    "Configuração aplicada.",
                  )
                }
              >
                Aplicar
              </button>
              <button
                className="hub-button"
                disabled={busy}
                onClick={() =>
                  command("TUNE SAVE", "Configuração gravada na placa.")
                }
              >
                Gravar na placa
              </button>
            </div>
          </section>
          {motor === 1 && m1 && (
            <section
              className="program-panel tuning-card"
              aria-label="Perfil do M1"
            >
              <h2>Perfil do M1</h2>
              <p>
                {m1.enabled
                  ? "Perfil individual ativo."
                  : "Perfil geral ativo."}{" "}
                Limite de 750 RPM.
              </p>
              <div className="tuning-fields">
                {m1Fields.map(([label, step], i) => (
                  <label key={label}>
                    {label}
                    <input
                      type="number"
                      step={step}
                      value={m1.values[i]}
                      disabled={busy}
                      onChange={(event) => {
                        const value = event.target.value;
                        setM1(
                          (profile) =>
                            profile && {
                              ...profile,
                              values: profile.values.map((field, j) =>
                                i === j ? value : field,
                              ),
                            },
                        );
                      }}
                    />
                  </label>
                ))}
              </div>
              <div className="program-actions">
                <button
                  className="hub-button hub-primary"
                  disabled={busy || m1.values.some((v) => !v.trim())}
                  onClick={() => applyM1()}
                >
                  Aplicar ao M1
                </button>
                <button
                  className="hub-button"
                  disabled={busy || !m1.enabled}
                  onClick={() => applyM1(true)}
                >
                  Usar perfil geral
                </button>
              </div>
            </section>
          )}
          <form
            className="program-panel tuning-card"
            onSubmit={(event) => {
              event.preventDefault();
              void action(async () => {
                const device = link.current;
                const text = consoleText.trim();
                if (
                  !device ||
                  !text ||
                  new TextEncoder().encode(text).length > 190
                )
                  return;
                try {
                  const reply = await send(device, text);
                  setLog((lines) => [
                    ...lines.slice(-39),
                    `> ${text}\n${reply}`,
                  ]);
                } catch (error) {
                  setLog((lines) => [
                    ...lines.slice(-39),
                    `> ${text}\n${(error as Error).message}`,
                  ]);
                }
              });
            }}
          >
            <h2>Console de bancada</h2>
            <div className="tuning-fields">
              <input
                aria-label="Comando da placa"
                placeholder="GET ENCODERS"
                value={consoleText}
                onChange={(event) => setConsoleText(event.target.value)}
              />
              <button
                className="hub-button"
                disabled={busy || !consoleText.trim()}
              >
                Consultar
              </button>
            </div>
            {log.length > 0 && <pre>{log.join("\n")}</pre>}
          </form>
        </div>
      )}
    </main>
  );
}
