export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getServerUser } from "@/lib/supabase/auth-server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { criarLimite, ipDe } from "@/lib/portal/limite";
import { corpoErroCliente, MAX_BYTES } from "@/lib/obs/erro-cliente";

// CAIXA-PRETA + TRILHA DO NAVEGADOR. "Clico e nada acontece" não deixa rastro no servidor; aqui a
// tela manda erro JS e cada passo importante (criar, A fazer, anexar, entregar…). PERSISTIDO em
// trilha_navegador (18/09): o stdout do container era apagado a cada deploy — perdemos 45 registros.
//
// SEM LOGIN DE PROPÓSITO: o portal e o cadastro (cliente, sem conta) também mandam erro. Por isso, desde
// 01/12/2026 (auditoria de segurança): corpo de no máximo 16 KB, só os campos conhecidos
// (lib/obs/erro-cliente.ts) e limite de frequência — por IP antes de tudo, e por pessoa (logada) ou
// IP (anônimo) depois. Acima do limite responde 429 e não grava.

// Teto por IP antes de consultar a sessão: a equipe inteira pode sair pelo mesmo IP do escritório.
const LIMITE_IP = criarLimite(300, 60_000);
// Depois de saber quem é: a trilha manda vários passos por minuto; anônimo manda pouco.
const LIMITE_PESSOA = criarLimite(120, 60_000);
const LIMITE_ANONIMO = criarLimite(30, 60_000);

const recusa = (status: number) => NextResponse.json({ ok: false }, { status });

export async function POST(req: NextRequest) {
  const ip = ipDe(req.headers);
  if (LIMITE_IP.estourou(ip)) return recusa(429);

  const declarado = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declarado) && declarado > MAX_BYTES) return recusa(413);
  const cru = await req.text().catch(() => "");
  if (Buffer.byteLength(cru, "utf8") > MAX_BYTES) return recusa(413);
  let parseado: unknown = null;
  try { parseado = JSON.parse(cru); } catch { /* inválido logo abaixo */ }
  const body = corpoErroCliente(parseado);
  if (!body) return recusa(400);

  const user = await getServerUser(req);
  if (user ? LIMITE_PESSOA.estourou(user.id) : LIMITE_ANONIMO.estourou(ip)) return recusa(429);

  const trilha = body.acao === "trilha";
  const msg = body.msg;
  // "acao {json}" → acao + detalhe
  const m = trilha ? msg.match(/^(\S+)\s*([\s\S]*)$/) : null;
  let detalhe: unknown = null;
  if (m?.[2]?.trim()) { try { detalhe = JSON.parse(m[2].trim()); } catch { detalhe = { bruto: m[2].trim().slice(0, 500) }; } }
  const linha = `${trilha ? "[trilha]" : "[erro-cliente]"} ${user?.email ?? "anon"} @ ${body.url}: ${msg}${body.stack ? `\n  ${body.stack.slice(0, 600).replace(/\n/g, "\n  ")}` : ""}`;
  (trilha ? console.log : console.error)(linha);
  await supabaseAdmin.from("trilha_navegador").insert({
    quem: user?.email ?? null, pagina: body.url, tipo: trilha ? "trilha" : "erro",
    acao: trilha ? (m?.[1] ?? msg.slice(0, 80)) : "erro-js", detalhe: trilha ? detalhe : { msg, stack: body.stack, acao: body.acao },
  }).then(({ error }) => { if (error) console.error("[trilha] não gravou:", error.message); });
  return NextResponse.json({ ok: true });
}
