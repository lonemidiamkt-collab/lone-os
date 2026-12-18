// app/api/processos/route.ts — biblioteca de processos: listar (em GAVETAS por setor) e criar.
//
// GET  → as gavetas que este login vê (lib/processos/permissoes.ts), com contagem, "atualizado em",
//        os processos de cada uma e o que o papel pode fazer nela. A gaveta ADM (só gestão) é
//        filtrada AQUI, no servidor: quem não é gestão não recebe nem o processo nem a contagem.
// POST → cria rascunho. Dois modos:
//        { texto, area, tipo }        → a IA redige no padrão e devolve o que ainda falta
//        { rascunho, area, tipo }     → salva um rascunho já revisado por gente
//
// Autorização SEMPRE aqui, nunca só na tela (lib/api/require-role.ts explica por quê).

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextRequest, NextResponse } from "next/server";
import { requireRole, type Papel } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { pode, podeVerGaveta, gavetasVisiveis, gavetaDoPapel, areasQuePodeCriar } from "@/lib/processos/permissoes";
import { AREAS_ORIGINAIS, GAVETAS, ehArea, gaveta } from "@/lib/processos/gavetas";
import { temTabelaAnexos } from "@/lib/processos/anexos";
import {
  redigirProcesso, validarProcesso, podeSalvar, pendencias,
  type AreaProcesso, type TipoDoc, type ProcessoRascunho,
} from "@/lib/processos/redator";

const TODOS: Papel[] = ["admin", "manager", "traffic", "social", "designer", "comercial"];
const TIPOS: TipoDoc[] = ["processo", "playbook", "sop", "checklist", "politica", "template"];

const slugify = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

/** Código curto e falável por área: SOC-01, DES-02, CS-03. Dá pra citar em conversa e em card. */
async function proximoCodigo(area: AreaProcesso): Promise<string> {
  const prefixo = gaveta(area)?.prefixo ?? "GER";
  // Pelo prefixo, não pela área: antes da migration, filtrar area = 'design' no banco dá erro de enum.
  const { data } = await supabaseAdmin.from("processes").select("code").ilike("code", `${prefixo}-%`).is("deleted_at", null);
  const n = (data ?? []).reduce((max, r) => {
    const m = /(\d+)$/.exec((r.code as string) || "");
    return m ? Math.max(max, parseInt(m[1], 10)) : max;
  }, 0);
  return `${prefixo}-${String(n + 1).padStart(2, "0")}`;
}

const maisRecente = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);

export async function GET(req: NextRequest) {
  const gate = await requireRole(req, TODOS);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const area = url.searchParams.get("area");
  const tipo = url.searchParams.get("tipo");
  const busca = (url.searchParams.get("q") || "").trim();

  let q = supabaseAdmin
    .from("processes")
    .select("id, code, slug, title, area, doc_type, status, summary, tags, updated_at, active_version_id")
    .is("deleted_at", null)
    .order("area").order("code");
  // A área é filtrada no código (abaixo), não aqui: o banco sem a migration das gavetas recusa
  // 'design'/'adm' como valor do enum e a lista inteira cairia.
  if (tipo && TIPOS.includes(tipo as TipoDoc)) q = q.eq("doc_type", tipo);
  if (busca) q = q.or(`title.ilike.%${busca}%,summary.ilike.%${busca}%,code.ilike.%${busca}%`);

  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // VISIBILIDADE POR GAVETA, no servidor: o que o papel não vê não sai daqui.
  const visiveis = (data ?? []).filter((p) =>
    podeVerGaveta(gate.papel, p.area as string) && (!area || p.area === area));

  // Quantos passos cada um tem — a pergunta que a pessoa faz ANTES de abrir ("dá pra ler agora
  // ou deixo pra depois?"). Sem isso ela abre os cinco pra descobrir. Uma consulta só, em lote.
  const versoes = visiveis.map((p) => p.active_version_id).filter(Boolean) as string[];
  const passosPorVersao = new Map<string, number>();
  if (versoes.length) {
    const { data: passos } = await supabaseAdmin
      .from("process_steps").select("version_id").in("version_id", versoes);
    for (const s of passos ?? []) {
      const k = s.version_id as string;
      passosPorVersao.set(k, (passosPorVersao.get(k) ?? 0) + 1);
    }
  }

  // Anexos por gaveta (contagem e data). Sem a migration, a gaveta segue com os processos e a tela
  // avisa que anexar ainda não está disponível — em vez de cair.
  const ordem = gavetasVisiveis(gate.papel);
  const anexosOk = await temTabelaAnexos();
  const anexosPorArea = new Map<string, { total: number; atualizado: string | null }>();
  let erroAnexos: string | null = null;
  if (anexosOk && ordem.length) {
    const { data: ax, error: eAx } = await supabaseAdmin.from("process_attachments")
      .select("area, updated_at").in("area", ordem).is("deleted_at", null);
    if (eAx) erroAnexos = eAx.message;
    for (const a of ax ?? []) {
      const k = a.area as string;
      const atual = anexosPorArea.get(k) ?? { total: 0, atualizado: null };
      anexosPorArea.set(k, { total: atual.total + 1, atualizado: maisRecente(atual.atualizado, a.updated_at as string) });
    }
  }

  const processos = visiveis.map((p) => ({
    ...p, passos: passosPorVersao.get(p.active_version_id as string) ?? 0,
  }));

  const gavetas = ordem.map((chave) => {
    const g = GAVETAS.find((x) => x.chave === chave)!;
    const lista = processos.filter((p) => p.area === chave);
    const ax = anexosPorArea.get(chave) ?? { total: 0, atualizado: null };
    const atualizadoEm = lista.reduce<string | null>((m, p) => maisRecente(m, p.updated_at as string), ax.atualizado);
    return {
      chave, rotulo: g.rotulo, curto: g.curto, descricao: g.descricao,
      total: lista.length,
      publicados: lista.filter((p) => p.status === "active").length,
      anexos: ax.total,
      atualizadoEm,
      restrita: chave === "adm",
      podeCriar: pode(gate.papel, "criar", chave),
      podeAnexar: pode(gate.papel, "anexar", chave),
      // Antes da migration, design/adm existem só no código: a tela avisa em vez de oferecer o que o banco recusa.
      precisaMigracao: !AREAS_ORIGINAIS.includes(chave) && !anexosOk,
    };
  });

  return NextResponse.json({
    processos,
    gavetas,
    minhaGaveta: gavetaDoPapel(gate.papel),
    areasQuePodeCriar: areasQuePodeCriar(gate.papel),
    anexosDisponiveis: anexosOk,
    erroAnexos,
    papel: gate.papel,
  });
}

export async function POST(req: NextRequest) {
  const gate = await requireRole(req, TODOS);
  if (gate instanceof NextResponse) return gate;

  const body = await req.json().catch(() => ({}));
  const area = (body?.area as AreaProcesso) || "geral";
  const tipo = (body?.tipo as TipoDoc) || "processo";
  if (!ehArea(area) || !TIPOS.includes(tipo)) {
    return NextResponse.json({ error: "Área ou tipo inválido." }, { status: 400 });
  }
  if (!pode(gate.papel, "criar", area)) {
    return NextResponse.json({ error: `Seu papel não escreve processo da gaveta ${gaveta(area)?.rotulo ?? area}.` }, { status: 403 });
  }

  // ── Modo 1: a IA redige a partir do texto corrido ──────────────────────────
  let rascunho = body?.rascunho as ProcessoRascunho | undefined;
  if (!rascunho) {
    const texto = (body?.texto as string) || "";
    if (texto.trim().length < 40) {
      return NextResponse.json({ error: "Descreva o processo com um pouco mais de detalhe (mínimo ~40 caracteres)." }, { status: 400 });
    }
    const r = await redigirProcesso({ texto, area, tipo, contexto: body?.contexto as string });
    if (!r.ok || !r.data) return NextResponse.json({ error: r.error || "A IA não conseguiu redigir agora." }, { status: 502 });
    rascunho = r.data;
  }

  const problemas = validarProcesso(rascunho);
  // ?revisar=1 → só devolve o rascunho + o que falta, sem gravar. É o passo de revisão humana:
  // a pessoa lê, corrige e só então salva. Publicar continua sendo outra ação, da gestão.
  if (req.nextUrl.searchParams.get("revisar") === "1") {
    return NextResponse.json({ rascunho, problemas, pendencias: pendencias(rascunho), podeSalvar: podeSalvar(problemas) });
  }
  if (!podeSalvar(problemas)) {
    return NextResponse.json({ error: "O rascunho ainda não está executável.", problemas }, { status: 422 });
  }

  const code = await proximoCodigo(area);
  const autor = gate.user.email || "desconhecido";

  const { data: proc, error: e1 } = await supabaseAdmin.from("processes").insert({
    code, slug: `${slugify(rascunho.titulo)}-${code.toLowerCase()}`,
    title: rascunho.titulo, area, doc_type: tipo,
    status: "draft",
    summary: rascunho.objetivo?.slice(0, 240) ?? null,
    created_by: autor,
  }).select("id, slug, code").maybeSingle();
  if (e1 || !proc) {
    // Banco ainda sem a migration das gavetas: o enum não conhece design/adm. Diz o que falta, sem erro cru.
    if (e1 && /invalid input value for enum/i.test(e1.message) && !AREAS_ORIGINAIS.includes(area)) {
      return NextResponse.json({
        error: `A gaveta ${gaveta(area)?.rotulo ?? area} ainda não está liberada no banco (falta aplicar a migration das gavetas). Salve em outra gaveta ou peça para aplicar.`,
      }, { status: 503 });
    }
    return NextResponse.json({ error: e1?.message || "Não consegui criar o processo." }, { status: 500 });
  }

  const { data: ver, error: e2 } = await supabaseAdmin.from("process_versions").insert({
    process_id: proc.id, version: "1.0", status: "draft",
    objective: rascunho.objetivo, problem: rascunho.problema, scope: rascunho.escopo,
    out_of_scope: rascunho.foraDeEscopo, trigger_event: rascunho.gatilho, frequency: rascunho.frequencia,
    prerequisites: rascunho.preRequisitos, inputs: rascunho.entradas, outputs: rascunho.saidas,
    completion_criteria: rascunho.criterioPronto, quality_criteria: rascunho.criteriosQualidade,
    sla: rascunho.sla, kpis: rascunho.kpis, risks: rascunho.riscos, exceptions: rascunho.excecoes,
    created_by: autor,
  }).select("id").maybeSingle();
  if (e2 || !ver) return NextResponse.json({ error: e2?.message || "Não consegui gravar a versão." }, { status: 500 });

  if (rascunho.passos?.length) {
    const { error: e3 } = await supabaseAdmin.from("process_steps").insert(
      rascunho.passos.map((s, i) => ({
        version_id: ver.id, seq: s.seq || i + 1, title: s.titulo, instruction: s.instrucao,
        role: s.papel, system_ref: s.sistema, sla_minutes: s.slaMinutos,
        decision_type: s.decisao, evidence_type: s.evidencia,
        evidence_required: !s.opcional, optional: s.opcional,
      })),
    );
    if (e3) return NextResponse.json({ error: `Passos: ${e3.message}` }, { status: 500 });
  }

  await supabaseAdmin.from("audit_log").insert({
    table_name: "processes", operation: "created", record_id: proc.id,
    user_role: gate.papel, user_name: autor, new_data: { code, title: rascunho.titulo, area },
  }).then(() => {}, () => {}); // auditoria não derruba a criação

  return NextResponse.json({
    ok: true, id: proc.id, slug: proc.slug, code: proc.code,
    avisos: problemas.filter((p) => p.gravidade === "aviso"),
    pendencias: pendencias(rascunho),
  });
}
