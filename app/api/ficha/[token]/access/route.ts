// app/api/ficha/[token]/access/route.ts — portão do link do cliente. Recebe o PIN (1ª palavra
// do nome da loja), valida token + PIN no servidor e SÓ ENTÃO devolve os dados (crescimento +
// status do diagnóstico). Nada sensível é renderizado antes do PIN. Rate-limit por token (depois
// de validado) + trava por PIN errado, por link e por IP (lib/fichaViva/pin.ts).

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { fichaLiberada, COLUNAS_ACESSO_FICHA } from "@/lib/fichaViva/link";
import { computeGrowth, type GrowthRow } from "@/lib/fichaViva/growth";
import { checkAccessCode, ipTravado, pinTravado, registrarTentativaPin, mensagemTrava } from "@/lib/fichaViva/pin";
import { criarLimite, ipDe } from "@/lib/portal/limite";
import { WHATSAPP_EQUIPE } from "@/lib/portal/contato";
import { normalizarRespostas } from "@/lib/fichaViva/raiox";

const LIMITE = criarLimite(10, 60_000); // até 10 chamadas/min por link

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ip = ipDe(req.headers);
  // Trava do IP vem antes do banco: quem já errou demais não gasta nem uma consulta.
  const esperaIp = ipTravado(ip);
  if (esperaIp) return NextResponse.json({ error: mensagemTrava(esperaIp) }, { status: 429 });
  // Token é sempre UUID (crypto.randomUUID) — valida o formato antes do .or() (evita injeção de filtro)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) {
    return NextResponse.json({ error: "Link inválido" }, { status: 404 });
  }

  const { data: client } = await supabaseAdmin
    .from("clients")
    .select(`id, name, nome_fantasia, whatsapp_team_phone, portal_welcome_message, ficha_viva_token, ficha_viva_raiox_token, ${COLUNAS_ACESSO_FICHA}`)
    .or(`ficha_viva_token.eq.${token},ficha_viva_raiox_token.eq.${token}`)
    .single();
  // Mesma regra do portal: desligado, revogado, ex-cliente (arquivado/churn) e pausado não abrem.
  if (!client || !fichaLiberada(client)) {
    return NextResponse.json({ error: "Link inválido ou expirado" }, { status: 404 });
  }
  if (LIMITE.estourou(token)) return NextResponse.json({ error: "Muitas tentativas. Aguarde 1 minuto." }, { status: 429 });

  // Escopo pelo token: link do vendedor (raiox) NÃO recebe financeiro E não exige PIN.
  const scope: "full" | "raiox" = client.ficha_viva_raiox_token === token ? "raiox" : "full";

  const body = await req.json().catch(() => ({}));
  const nome = (client.nome_fantasia as string) || (client.name as string);
  if (scope === "full") {
    const espera = pinTravado(token, ip);
    if (espera) return NextResponse.json({ error: mensagemTrava(espera) }, { status: 429 });
    const certo = checkAccessCode(nome, String(body?.code ?? ""));
    registrarTentativaPin(token, ip, certo);
    if (!certo) return NextResponse.json({ error: "Código de acesso incorreto." }, { status: 401 });
  }

  // 21/10/2026 (auditoria 1.3): o link do dono abre o Raio-X com a ÚLTIMA resposta enviada — antes
  // "atualizar" abria vazio. Falha de leitura não vira "nunca respondeu": devolve erro.
  const { data: ultima, error: errDiag } = await supabaseAdmin
    .from("client_diagnostics")
    .select("respostas, answered_at")
    .eq("client_id", client.id as string)
    .order("answered_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (errDiag) return NextResponse.json({ error: "Não consegui carregar agora. Tente de novo em instantes." }, { status: 503 });

  const base = {
    ok: true,
    scope,
    clientName: nome,
    whatsappPhone: (client.whatsapp_team_phone as string) || WHATSAPP_EQUIPE,
    welcomeMessage: (client.portal_welcome_message as string) || null,
    alreadyAnswered: !!ultima,
    respondidoEm: (ultima?.answered_at as string) ?? null,
  };

  // Vendedor (sem PIN): sem crescimento/financeiro E sem as respostas anteriores — elas podem ter a
  // meta de faturamento do dono. O envio dele completa o anterior em vez de apagar (lib/fichaViva/raiox.ts).
  if (scope === "raiox") return NextResponse.json(base);

  // Dono: crescimento (faturamento/vendas/ticket do negócio)
  const { data: fin, error: errFin } = await supabaseAdmin
    .from("client_financial_results")
    .select("month, revenue, vendas, ticket")
    .eq("client_id", client.id as string)
    .order("month");
  // Falha de leitura não pode virar "ainda não temos meses lançados".
  if (errFin) return NextResponse.json({ error: "Não consegui carregar seus números agora. Tente de novo em instantes." }, { status: 503 });
  const rows: GrowthRow[] = (fin ?? []).map((r) => ({
    month: r.month as string,
    revenue: Number(r.revenue) || 0,
    vendas: r.vendas != null ? Number(r.vendas) : null,
    ticket: r.ticket != null ? Number(r.ticket) : null,
  }));

  return NextResponse.json({
    ...base,
    ultimasRespostas: normalizarRespostas(ultima?.respostas),
    growth: computeGrowth(rows),
    series: rows.map((r) => ({ month: r.month, revenue: r.revenue, vendas: r.vendas, ticket: r.ticket })),
  });
}
