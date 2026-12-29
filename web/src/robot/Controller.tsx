import { useEffect, useRef, useState } from "react";
import { localRobotBridge, robotJson } from "./robotDevice";

type SerialPort = {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
} & Pick<EventTarget, "addEventListener" | "removeEventListener">;
const serial = (
  navigator as Navigator & {
    serial?: { requestPort(): Promise<SerialPort> };
  }
).serial;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const encode = (value: string) =>
  Array.from(encoder.encode(value), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
const decode = (value: string) =>
  decoder.decode(
    Uint8Array.from(value.match(/../g) ?? [], (byte) => parseInt(byte, 16)),
  );

class UsbController {
  private sequence = crypto.getRandomValues(new Uint32Array(1))[0] & 0xffffff;
  constructor(
    private port: SerialPort,
    private releaseWifi?: () => void,
  ) {
    if (releaseWifi)
      port.addEventListener("disconnect", releaseWifi, { once: true });
  }

  async close() {
    try {
      await this.port.close();
    } finally {
      if (this.releaseWifi) {
        this.port.removeEventListener("disconnect", this.releaseWifi);
        this.releaseWifi();
      }
    }
  }

  async request(command: string) {
    const text = encoder.encode(command);
    const sequence = ++this.sequence & 0xffffff;
    const tail = [1, sequence >> 16, (sequence >> 8) & 255, sequence & 255];
    const writer = this.port.writable.getWriter();
    try {
      await writer.write(
        Uint8Array.of(170, 85, 170, 85, text.length, ...text, ...tail),
      );
    } finally {
      writer.releaseLock();
    }
    const reader = this.port.readable.getReader();
    const timeout = window.setTimeout(
      () => void reader.cancel().catch(() => {}),
      2500,
    );
    const pending: number[] = [];
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) throw Error("Sem resposta pelo USB. Reconecte o cabo.");
        for (const byte of value) pending.push(byte);
        while (pending.length >= 5) {
          if (
            pending[0] !== 170 ||
            pending[1] !== 85 ||
            pending[2] !== 170 ||
            pending[3] !== 85 ||
            pending[4] > 200
          ) {
            pending.shift();
            continue;
          }
          const size = pending[4];
          if (pending.length < size + 9) break;
          const frame = pending.splice(0, size + 9);
          if (tail.every((byte, i) => frame[size + 5 + i] === byte))
            return decoder.decode(Uint8Array.from(frame.slice(5, size + 5)));
        }
      }
    } finally {
      clearTimeout(timeout);
      reader.releaseLock();
    }
  }
}

export const supportsUsb = Boolean(serial);

async function reserveUsb() {
  if (!localRobotBridge()) return;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch("/api/rdk/usb", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: controller.signal,
    });
    // A static copy of the Hub can use Web Serial without the local bridge.
    if ([404, 405, 501].includes(response.status)) {
      controller.abort();
      return;
    }
    if (response.status === 409)
      throw Error("A conexão com o robô está ocupada por outra sessão.");
    if (!response.ok || !response.body)
      throw Error("O Hub não conseguiu liberar a conexão Wi-Fi para o USB.");
    void response.body.pipeTo(new WritableStream()).catch(() => {});
    return () => controller.abort();
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function connectUsb() {
  if (!serial) throw Error("A porta USB requer Chrome ou Edge.");
  const port = await serial.requestPort();
  const releaseWifi = await reserveUsb();
  try {
    await port.open({ baudRate: 512000 });
    return new UsbController(port, releaseWifi);
  } catch (error) {
    releaseWifi?.();
    throw error;
  }
}

export const direct =
  /^http:$/.test(location.protocol) &&
  /^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(location.hostname);
function Wireless({ address }: { address: string }) {
  const [status, show] = useState("Consultando a placa…");
  const [ip, setIp] = useState(address);
  useEffect(() => {
    if (address) setIp(address);
  }, [address]);
  useEffect(() => {
    if (!direct) return;
    const controller = new AbortController();
    let timer = 0;
    async function poll() {
      const cancel = new AbortController();
      const abort = () => cancel.abort();
      controller.signal.addEventListener("abort", abort);
      const timeout = window.setTimeout(abort, 3000);
      try {
        const res = await fetch("/hub/status", {
          signal: cancel.signal,
          cache: "no-store",
        });
        const data = await res.json();
        if (data.hub !== 1 || !Array.isArray(data.counts)) throw Error();
        show("Wi-Fi conectado · Encoders M1 a M4 — " + data.counts.join(" / "));
      } catch {
        show(
          "Sem resposta. Confira se os dois dispositivos estão na mesma rede local.",
        );
      } finally {
        clearTimeout(timeout);
        controller.signal.removeEventListener("abort", abort);
        if (!controller.signal.aborted) timer = window.setTimeout(poll, 1000);
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);
  if (direct)
    return (
      <section className="program-panel controller-form">
        <h2>Controlador local</h2>
        <p>{status}</p>
        <p>
          Abra Programação para executar blocos e Lua. Consulte a chave de
          execução pelo USB no Hub público.
        </p>
      </section>
    );
  return (
    <section className="program-panel controller-form">
      <h2>Wi-Fi sem internet</h2>
      <p>
        Conecte o dispositivo e o controlador à mesma rede local. Não é preciso
        ter internet. Para configurar o Wi-Fi de 2,4 GHz ou consultar o IP da
        placa, use a conexão USB.
      </p>
      <label>
        IP do controlador{" "}
        <input
          inputMode="decimal"
          value={ip}
          onChange={(e) => setIp(e.target.value.trim())}
        />
      </label>
      <button
        className="hub-button hub-primary"
        disabled={
          !/^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(ip) ||
          ip.split(".").length !== 4 ||
          !ip
            .split(".")
            .every((n) => /^(0|[1-9]\d{0,2})$/.test(n) && Number(n) < 256)
        }
        onClick={() =>
          window.open(
            "http://" + ip + "/#controlador",
            "_blank",
            "noopener,noreferrer",
          )
        }
      >
        Conectar por Wi-Fi
      </button>
      <small>
        Abre o Hub da placa em outra aba. Salve o endereço local nos favoritos
        para acessar sem internet.
      </small>
    </section>
  );
}
export function Controller() {
  const [webKey, setWebKey] = useState("");
  const [address, setAddress] = useState("");
  const connection = useRef<UsbController | null>(null);
  const disposed = useRef(false);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [canName, setCanName] = useState(false);
  const [ssid, setSsid] = useState("");
  const [password, setPassword] = useState("");
  const [network, setNetwork] = useState("");
  const [networks, setNetworks] = useState<
    { ssid: string; strength: number }[]
  >([]);
  const [message, setMessage] = useState("");

  useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
      const device = connection.current;
      connection.current = null;
      if (device) void device.close().catch(() => {});
    };
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Falha no USB.");
    } finally {
      if (disposed.current || !connection.current) setConnected(false);
      setBusy(false);
    }
  }

  async function readNetwork(device: UsbController, readSsid = false) {
    const [version, encoded, ip, reason] = (
      await device.request("WIFI GET CONFIG")
    ).split(",");
    if (version !== "WC1")
      throw Error("Atualize o firmware para configurar a rede pelo USB.");
    if (readSsid) setSsid(decode(encoded));
    setAddress(ip === "-" ? "" : ip);
    setNetwork(
      ip !== "-"
        ? `IP ${ip}`
        : reason === "0"
          ? "Wi-Fi sem conexão"
          : `Wi-Fi sem conexão · código ${reason}`,
    );
    return ip !== "-";
  }

  async function connect() {
    const device = await connectUsb();
    if (disposed.current) {
      await device.close();
      return;
    }
    connection.current = device;
    try {
      await readNetwork(device, true);
      const reply = await device.request("CONTROLLER NAME GET");
      setCanName(reply.startsWith("NAME,"));
      setName(reply.startsWith("NAME,") ? decode(reply.slice(5)) : "");
      const key = await device.request("WEB KEY");
      setWebKey(/^[a-f0-9]{24}$/.test(key) ? key : "");
      setConnected(true);
    } catch (error) {
      connection.current = null;
      await device.close().catch(() => {});
      throw error;
    } finally {
      if (disposed.current) await device.close().catch(() => {});
    }
  }

  async function saveName(device: UsbController) {
    if (
      (await device.request("CONTROLLER NAME SET " + encode(name.trim()))) !==
      "OK"
    )
      throw Error("O controlador não confirmou a gravação do nome.");
    setName(name.trim());
    setMessage("Nome salvo no controlador.");
  }

  async function scanNetworks(device: UsbController) {
    setNetworks([]);
    setMessage("Buscando redes de 2,4 GHz…");
    if ((await device.request("WIFI SCAN")) !== "OK")
      throw Error(
        "O ESP32 não iniciou a busca. Confira o firmware e tente novamente.",
      );
    for (let attempt = 0; attempt < 34 && !disposed.current; attempt++) {
      await new Promise((resolve) => window.setTimeout(resolve, 350));
      if (disposed.current) return;
      const reply = await device.request("WIFI SCAN STATUS");
      if (reply === "SCAN,BUSY") continue;
      if (reply === "ERR SCAN")
        throw Error("O rádio do ESP32 não concluiu a busca. Tente novamente.");
      if (!/^SCAN,\d+$/.test(reply)) throw Error("Resposta de busca inválida.");
      const count = Number(reply.slice(5));
      if (count > 32) throw Error("Resposta de busca inválida.");
      const entries = new Map<string, number>();
      for (let i = 0; i < count && !disposed.current; i++) {
        const [tag, encoded, signal] = (
          await device.request(`WIFI SCAN GET ${i}`)
        ).split(",");
        if (tag !== "AP") throw Error("A lista de redes não pôde ser lida.");
        const strength = Number(signal);
        const ssid = decode(encoded);
        if (ssid && Number.isFinite(strength))
          entries.set(ssid, Math.max(strength, entries.get(ssid) ?? -Infinity));
      }
      setNetworks(
        [...entries]
          .map(([ssid, strength]) => ({ ssid, strength }))
          .sort((a, b) => b.strength - a.strength),
      );
      setMessage(
        entries.size
          ? "Selecione uma rede na lista."
          : "Nenhuma rede de 2,4 GHz encontrada.",
      );
      return;
    }
    if (!disposed.current)
      throw Error("A busca não terminou. Tente novamente.");
  }

  async function saveNetwork(device: UsbController) {
    const reply = await device.request(
      `WIFI SET ${encode(ssid)} ${encode(password)}`,
    );
    if (reply !== "OK")
      throw Error(
        reply === "ERR BUSY"
          ? "Pare os motores antes de trocar a rede."
          : "O controlador não confirmou a gravação da rede.",
      );
    setPassword("");
    setMessage("Rede salva no controlador. Aguardando conexão…");
    for (let attempt = 0; attempt < 8 && !disposed.current; attempt++) {
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
      if (disposed.current) break;
      if (await readNetwork(device)) {
        setMessage("Rede salva e conectada.");
        return;
      }
    }
    setMessage("Rede salva. Confira o status da conexão.");
  }

  const nameBytes = encoder.encode(name.trim()).length;
  const ssidBytes = encoder.encode(ssid).length;
  const passwordBytes = encoder.encode(password).length;
  const onDevice = (action: (device: UsbController) => Promise<void>) => {
    const device = connection.current;
    if (device)
      void run(async () => {
        try {
          await action(device);
        } finally {
          if (disposed.current) await device.close().catch(() => {});
        }
      });
  };

  return (
    <main className="hub-program controller-page">
      <h1>Controlador</h1>
      <Wireless address={address} />
      {connected && webKey && (
        <details>
          <summary>Ver chave de execução Wi-Fi</summary>
          <code>{webKey}</code>
          <p>Use somente em uma rede local de confiança.</p>
        </details>
      )}
      {direct ? null : (
        <>
          <h2>USB</h2>
          {!connected && (
            <p>Conecte o controlador ao computador pelo cabo USB de dados.</p>
          )}
          {!serial && (
            <p>
              Abra o Hub local no Chrome ou no Edge para acessar a porta USB.
            </p>
          )}
          {!connected ? (
            <button
              className="hub-button hub-primary"
              disabled={!serial || busy}
              onClick={() => void run(connect)}
            >
              Conectar por USB
            </button>
          ) : (
            <button
              className="hub-button"
              disabled={busy}
              onClick={() =>
                onDevice(async (device) => {
                  await device.close();
                  connection.current = null;
                  setPassword("");
                  setNetworks([]);
                })
              }
            >
              Desconectar
            </button>
          )}
        </>
      )}
      {connected && (
        <>
          <form
            className="program-panel controller-form"
            onSubmit={(event) => {
              event.preventDefault();
              onDevice(saveName);
            }}
          >
            <h2>Nome do controlador</h2>
            <label>
              Nome{" "}
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={!canName || busy}
              />
            </label>
            {!canName && (
              <p>Atualize o firmware para salvar um nome na placa.</p>
            )}
            <button
              className="hub-button"
              disabled={!canName || busy || !nameBytes || nameBytes > 48}
            >
              Salvar nome
            </button>
          </form>
          <form
            className="program-panel controller-form"
            onSubmit={(event) => {
              event.preventDefault();
              onDevice(saveNetwork);
            }}
          >
            <h2>Wi-Fi</h2>
            <p>{network}</p>
            <button
              type="button"
              className="hub-button"
              disabled={busy || !localRobotBridge()}
              onClick={() =>
                onDevice(async (device) => {
                  const key = await device.request("GET WIFI KEY");
                  await robotJson("tuning", { action: "pair", key });
                  setMessage("Controlador vinculado ao Hub via Wi-Fi.");
                })
              }
            >
              Vincular ao Hub por USB
            </button>
            <button
              type="button"
              className="hub-button"
              disabled={busy}
              onClick={() => onDevice(scanNetworks)}
            >
              Buscar redes
            </button>
            {networks.length > 0 && (
              <label>
                Redes disponíveis
                <select
                  value={
                    networks.some((item) => item.ssid === ssid) ? ssid : ""
                  }
                  disabled={busy}
                  onChange={(event) => {
                    setSsid(event.target.value);
                    setPassword("");
                  }}
                >
                  <option value="" disabled>
                    Selecione uma rede
                  </option>
                  {networks.map(({ ssid, strength }) => (
                    <option key={ssid} value={ssid}>
                      {ssid} ({strength} dBm)
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Rede de 2,4 GHz{" "}
              <input
                value={ssid}
                onChange={(event) => setSsid(event.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              Senha WPA2{" "}
              <input
                type="password"
                autoComplete="off"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={busy}
              />
            </label>
            <div className="controller-actions">
              <button
                className="hub-button hub-primary"
                disabled={
                  busy ||
                  ssidBytes < 1 ||
                  ssidBytes > 32 ||
                  passwordBytes < 8 ||
                  passwordBytes > 63
                }
              >
                Salvar e conectar
              </button>
              <button
                type="button"
                className="hub-button"
                disabled={busy}
                onClick={() =>
                  onDevice(async (device) => {
                    await readNetwork(device);
                  })
                }
              >
                Atualizar status
              </button>
            </div>
          </form>
        </>
      )}
      <p role="status">{message}</p>
    </main>
  );
}
