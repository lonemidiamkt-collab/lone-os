// lib/processos/carregar.ts — lê do banco os processos PUBLICADOS, já montados como documento
// (./documento.ts). Fonte única do PDF (um processo e a gaveta inteira) e do contexto dos agentes.
//
// "Publicado" = processes.status 'active' com active_version_id. O que se lê é SEMPRE a versão
// ativa: o PDF reflete o que está no ar, nunca o rascunho em edição.

import { supabaseAdmin } from "@/lib/supabase/server";
import { montarDocumento, type DocProcesso, type LinhaPasso, type LinhaVersao } from "./documento";
import type { AreaProcesso } from "./gavetas";

export interface Publicado {
  id: string;
  slug: string;
  area: string;
  updatedAt: string | null;
  doc: DocProcesso;
}

const COLS_PROC = "id, code, slug, title, area, doc_type, summary, status, active_version_id, updated_at";

async function montar(procs: Record<string, unknown>[]): Promise<Publicado[]> {
  const versoesIds = procs.map((p) => p.active_version_id as string).filter(Boolean);
  if (!versoesIds.length) return [];
  const [vQ, sQ] = await Promise.all([
    supabaseAdmin.from("process_versions").select("*").in("id", versoesIds),
    supabaseAdmin.from("process_steps").select("*").in("version_id", versoesIds).order("seq"),
  ]);
  if (vQ.error) throw new Error(`process_versions: ${vQ.error.message}`);
  if (sQ.error) throw new Error(`process_steps: ${sQ.error.message}`);

  const versoes = new Map((vQ.data ?? []).map((v) => [v.id as string, v as unknown as LinhaVersao & { id: string; status: string }]));
  const passos = new Map<string, LinhaPasso[]>();
  for (const s of sQ.data ?? []) {
    const k = s.version_id as string;
    if (!passos.has(k)) passos.set(k, []);
    passos.get(k)!.push(s as unknown as LinhaPasso);
  }

  const out: Publicado[] = [];
  for (const p of procs) {
    const v = versoes.get(p.active_version_id as string);
    // Versão apontada mas não ativa (inconsistência antiga) não vira PDF "oficial".
    if (!v || v.status !== "active") continue;
    out.push({
      id: p.id as string, slug: p.slug as string, area: p.area as string,
      updatedAt: (p.updated_at as string) ?? null,
      doc: montarDocumento(
        { code: p.code as string, title: p.title as string, area: p.area as string, doc_type: p.doc_type as string, summary: p.summary as string | null },
        v, passos.get(v.id) ?? [],
      ),
    });
  }
  return out;
}

/** Os publicados destas gavetas, por código. Lança em falha de banco — quem chama decide o que dizer. */
export async function carregarPublicados(areas: AreaProcesso[]): Promise<Publicado[]> {
  if (!areas.length) return [];
  // Filtra a área no código, não no banco: antes da migration das gavetas, pedir area = 'design' ao
  // Postgres dá erro de enum. Os processos são poucos (dezenas), a lista inteira é barata.
  const { data, error } = await supabaseAdmin.from("processes").select(COLS_PROC)
    .eq("status", "active").not("active_version_id", "is", null).is("deleted_at", null)
    .order("code");
  if (error) throw new Error(`processes: ${error.message}`);
  const procs = (data ?? []).filter((p) => (areas as string[]).includes(p.area as string));
  return montar(procs as Record<string, unknown>[]);
}

/** Um processo pelo slug — publicado ou não. `publicado` é null quando ainda não há versão no ar. */
export async function carregarPublicadoPorSlug(slug: string): Promise<{ area: string; titulo: string; publicado: Publicado | null } | null> {
  const { data, error } = await supabaseAdmin.from("processes").select(COLS_PROC)
    .eq("slug", slug).is("deleted_at", null).maybeSingle();
  if (error) throw new Error(`processes: ${error.message}`);
  if (!data) return null;
  const ativo = data.status === "active" && !!data.active_version_id;
  const [publicado] = ativo ? await montar([data as Record<string, unknown>]) : [];
  return { area: data.area as string, titulo: data.title as string, publicado: publicado ?? null };
}
