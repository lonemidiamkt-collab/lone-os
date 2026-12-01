// lib/cs/log-seguro.ts — o que o log do container pode dizer de uma mensagem do WhatsApp
// (auditoria de segurança, 01/12/2026).
//
// O log do /api/cs/inbound gravava o telefone de quem escreveu (o JID é o número) e os primeiros
// caracteres de cada mensagem de cliente — dado pessoal guardado em texto puro no `docker logs`, sem
// prazo e sem controle de quem lê. Agora:
//   • telefone: só os 4 últimos dígitos ("•••8888@s.whatsapp.net");
//   • texto: nunca; no lugar, o tamanho ("42 caracteres"), que basta para depurar.
// Testes: tests/cs-log-seguro.test.ts.

/** Sequência de 8+ dígitos (telefone, com ou sem DDI) → só os 4 últimos. */
export function mascararTelefone(s: string | null | undefined): string {
  if (!s) return "";
  return s.replace(/\+?\d{8,}/g, (n) => `•••${n.slice(-4)}`);
}

/**
 * JID do WhatsApp para o log. Pessoa (@s.whatsapp.net, @c.us, @lid) → número mascarado. Grupo (@g.us)
 * fica como está, exceto o formato antigo "<telefone do criador>-<data>@g.us", que leva um telefone.
 */
export function jidParaLog(jid: string | null | undefined): string {
  if (!jid) return "";
  const [antes, dominio] = jid.split("@");
  if (dominio === "g.us") {
    const partes = antes.split("-");
    return partes.length > 1 ? `${mascararTelefone(partes[0])}-${partes.slice(1).join("-")}@g.us` : jid;
  }
  return mascararTelefone(jid);
}

/** Quem escreveu, para o log: o nome (se houver; mascarando número que venha no nome) ou o JID mascarado. */
export function autorParaLog(nome: string | null | undefined, jid: string | null | undefined): string {
  const n = (nome ?? "").trim();
  return n ? mascararTelefone(n) : jidParaLog(jid) || "?";
}

/** No lugar do texto da mensagem: só o tamanho. */
export function textoParaLog(texto: string | null | undefined): string {
  const t = texto ?? "";
  return t ? `${t.length} caracteres` : "vazio";
}
