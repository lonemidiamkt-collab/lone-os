// Log do /api/cs/inbound sem telefone inteiro e sem o texto da mensagem (auditoria 01/12/2026).
// Números inventados.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { mascararTelefone, jidParaLog, autorParaLog, textoParaLog } from "@/lib/cs/log-seguro";

describe("mascararTelefone", () => {
  it("deixa só os 4 últimos dígitos", () => {
    expect(mascararTelefone("5500900001234")).toBe("•••1234");
    expect(mascararTelefone("+5500900001234")).toBe("•••1234");
    expect(mascararTelefone("ligou do 00900005678 agora")).toBe("ligou do •••5678 agora");
  });
  it("número curto (código, hora, valor) fica como está", () => {
    expect(mascararTelefone("ok 4f2a às 14:30")).toBe("ok 4f2a às 14:30");
    expect(mascararTelefone("")).toBe("");
    expect(mascararTelefone(null)).toBe("");
  });
});

describe("jidParaLog", () => {
  it("JID de pessoa: número mascarado, domínio mantido", () => {
    expect(jidParaLog("5500900001234@s.whatsapp.net")).toBe("•••1234@s.whatsapp.net");
    expect(jidParaLog("123456789012345@lid")).toBe("•••2345@lid");
  });
  it("grupo novo fica como está; grupo antigo (telefone-data) mascara o telefone", () => {
    expect(jidParaLog("120363000000000000@g.us")).toBe("120363000000000000@g.us");
    expect(jidParaLog("5500900001234-1600000000@g.us")).toBe("•••1234-1600000000@g.us");
  });
});

describe("autorParaLog e textoParaLog", () => {
  it("usa o nome quando há; senão o JID mascarado", () => {
    expect(autorParaLog("Pessoa Inventada", "5500900001234@s.whatsapp.net")).toBe("Pessoa Inventada");
    expect(autorParaLog("", "5500900001234@s.whatsapp.net")).toBe("•••1234@s.whatsapp.net");
    expect(autorParaLog("5500900001234", null)).toBe("•••1234");
    expect(autorParaLog(null, null)).toBe("?");
  });
  it("o texto vira só o tamanho", () => {
    expect(textoParaLog("meu CPF é 000.000.000-00")).toBe("24 caracteres");
    expect(textoParaLog("")).toBe("vazio");
    expect(textoParaLog(undefined)).toBe("vazio");
  });
});

describe("a rota não loga mais o texto nem o JID cru", () => {
  const fonte = readFileSync(path.resolve(__dirname, "../app/api/cs/inbound/route.ts"), "utf8");
  const logs = fonte.split("\n").filter((l) => /console\.(log|warn|error|info)\(/.test(l));
  it("nenhum console.* com msg.text / p.texto / mensagem fatiados", () => {
    const ruins = logs.filter((l) => /(msg\.text|p\.texto|mensagem)\.slice\(/.test(l));
    expect(ruins).toEqual([]);
  });
  it("nenhum console.* com msg.authorJid sem máscara", () => {
    const ruins = logs.filter((l) => /msg\.authorJid/.test(l) && !/autorParaLog\(msg\.authorName, msg\.authorJid\)/.test(l));
    expect(ruins).toEqual([]);
  });
});
