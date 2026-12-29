import { connectUsb, direct } from "./Controller";
import type { LuaPlan } from "./luaProgram";
import type { RobotEvent } from "./robotDevice";

export async function executeDirect(
  plan: LuaPlan,
  signal: AbortSignal,
  emit: (event: RobotEvent) => void,
  key: string,
) {
  if (!("script" in plan)) throw Error("Abra um programa Lua para executar.");
  const bytes = new TextEncoder().encode(plan.script);
  if (!bytes.length || bytes.length > 16384 || bytes.includes(0))
    throw Error("Use um programa Lua válido de até 16 KiB.");
  if (direct && !/^[0-9a-f]{24}$/.test(key))
    throw Error("Informe a chave de execução exibida em Controlador via USB.");
  const id = crypto.getRandomValues(new Uint32Array(1))[0] & 0xffffff || 1;
  const usb = direct ? null : await connectUsb();
  let started = false;
  const request = async (cmd: string, stop = false) => {
    if (!stop) signal.throwIfAborted();
    let reply: string;
    if (usb) reply = await usb.request("WEB " + cmd);
    else {
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), 1800);
      try {
        const res = await fetch("/hub/lua", {
          method: "POST",
          headers: { "X-RDK-Key": key },
          body: cmd,
          signal: timeout.signal,
        });
        if (res.status === 403) throw Error("Chave de execução incorreta.");
        if (!res.ok) throw Error("Sem confirmação do controlador.");
        reply = await res.text();
      } finally {
        clearTimeout(timer);
      }
    }
    if (reply.startsWith("ERR"))
      throw Error(
        reply === "ERR BUSY"
          ? "Controlador ocupado."
          : "Comando recusado pela placa: " + reply,
      );
    return reply;
  };
  const ok = async (cmd: string) => {
    if ((await request(cmd)) !== "OK")
      throw Error("Resposta inesperada do controlador.");
  };
  try {
    await ok("BEGIN " + id + " " + bytes.length);
    for (let off = 0; off < bytes.length; off += 80) {
      const hex = Array.from(bytes.slice(off, off + 80), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join("");
      await ok("PUT " + id + " " + off + " " + hex);
    }
    started = true;
    await ok("RUN " + id);
    let cursor = 0;
    for (;;) {
      const [tag, state, marks, tick, ...fields] = (
        await request("POLL " + id)
      ).split(",");
      if (tag !== "LR" || fields.length !== 16)
        throw Error("Telemetria inválida.");
      const motors = Array.from({ length: 4 }, (_, i) => {
        const [mode, degrees, rpm, power] = fields
          .slice(4 * i, 4 * i + 4)
          .map(Number);
        return { mode, degrees, rpm, power };
      });
      emit({ type: "motors", timestamp: Number(tick), motors });
      if (plan.markers && cursor < Number(marks)) {
        const [prefix, pos, ...indices] = (
          await request("TRACE " + id + " " + cursor)
        ).split(",");
        if (prefix !== "MARKS" || Number(pos) !== cursor || !indices.length)
          throw Error("Histórico inválido.");
        for (const n of indices) {
          const m = plan.markers[Number(n) - 1];
          for (const block of m?.blocks ?? [])
            emit({ type: "block", id: block });
          if (m?.light !== undefined) emit({ type: "light", value: m.light });
          cursor++;
        }
        if (cursor < Number(marks)) continue;
      }
      if (state === "DONE") {
        started = false;
        return;
      }
      if (state === "FAIL")
        throw Error((await request("FAIL " + id)).replace(/^FAIL,/, ""));
      if (state !== "RUN") throw Error("Execução interrompida pela placa.");
      await new Promise((r) => setTimeout(r, 60));
    }
  } finally {
    if (started) await request("STOP " + id, true).catch(() => {});
    await usb?.close();
  }
}
