const chunkSize = 80;
const sourceLimit = 16384;
const slotCount = 8;
const encoded = (value) => Buffer.from(value, "utf8");

export function validSlot(slot) {
  if (!Number.isInteger(slot) || slot < 1 || slot > slotCount)
    throw Error("Selecione um dos oito espaços da placa.");
  return slot;
}

export function luaSource(value) {
  if (typeof value !== "string" || !value.trim() || value.includes("\0"))
    throw Error("Digite um programa Lua.");
  const bytes = encoded(value);
  if (bytes.length > sourceLimit) throw Error("O código excede 16 KiB.");
  return bytes;
}

async function expectOk(request, command) {
  if ((await request(command)) !== "OK")
    throw Error("O ESP32 rejeitou o comando Lua.");
}

export async function upload(request, id, source) {
  await expectOk(request, `LUA BEGIN ${id} ${source.length}`);
  for (let offset = 0; offset < source.length; offset += chunkSize) {
    const chunk = source.subarray(offset, offset + chunkSize).toString("hex");
    await expectOk(request, `LUA PUT ${id} ${offset} ${chunk}`);
  }
}

export async function readSlot(request, id, slot) {
  const [header, raw] = (
    await request(`LUA READ ${id} ${validSlot(slot)}`)
  ).split(",");
  const size = Number(raw);
  if (
    header !== "SIZE" ||
    !Number.isInteger(size) ||
    size < 1 ||
    size > sourceLimit
  )
    throw Error("O ESP32 devolveu um tamanho Lua inválido.");
  return size;
}

export async function library(request, id, { action, slot, name, script }) {
  if (action === "list") {
    const slots = [];
    for (let index = 1; index <= slotCount; ++index) {
      const reply = await request(`LUA NAME ${index}`);
      if (!/^NAME,(?:[a-f0-9]{2}){0,32}$/.test(reply))
        throw Error("Nome inválido na placa.");
      slots.push({
        slot: index,
        name: Buffer.from(reply.slice(5), "hex").toString("utf8"),
      });
    }
    return { slots };
  }
  validSlot(slot);
  if (action === "save") {
    if (
      typeof name !== "string" ||
      !name.trim() ||
      /[\x00-\x1f]/.test(name) ||
      encoded(name.trim()).length > 32
    )
      throw Error("Informe um nome de até 32 bytes.");
    await upload(request, id, luaSource(script));
    await expectOk(
      request,
      `LUA SAVE ${id} ${slot} ${encoded(name.trim()).toString("hex")}`,
    );
    return { ok: true };
  }
  if (action === "delete") {
    await expectOk(request, `LUA DELETE ${slot}`);
    return { ok: true };
  }
  if (action === "load") {
    const size = await readSlot(request, id, slot);
    const chunks = [];
    for (let offset = 0; offset < size; offset += chunkSize) {
      const [header, rawOffset, hex] = (
        await request(`LUA GET ${id} ${offset}`)
      ).split(",");
      if (
        header !== "DATA" ||
        Number(rawOffset) !== offset ||
        !/^[a-f0-9]+$/.test(hex) ||
        hex.length !== Math.min(chunkSize, size - offset) * 2
      )
        throw Error("Trecho Lua inválido na leitura.");
      chunks.push(Buffer.from(hex, "hex"));
    }
    return { script: Buffer.concat(chunks).toString("utf8") };
  }
  throw Error("Operação de memória inválida.");
}
