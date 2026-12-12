export const runtime = "nodejs"; // vault usa crypto nativo de Node

import { aoConcluirCadastro, ligarCadastroNovo } from "@/lib/crm/ligar-cadastro";
import { NextRequest, NextResponse } from "next/server";
import { faixaValida } from "@/lib/empresa/receita";
import { listaDocs, removerDocDaLista } from "@/lib/onboarding/docs";
import { ACOES_PUBLICAS_DO_CADASTRO } from "@/lib/onboarding/acoes";
import { sincronizarRascunho } from "@/lib/onboarding/sincronia-server";
import { acessosDoRascunho, paraPaginaPublica, faltasNosAcessosDoEnvio, ACESSOS, COLUNAS_SENHA } from "@/lib/onboarding/acessos";
import { fichaDoEnvio, observacaoDoCliente, COLUNAS_DO_ENVIO } from "@/lib/onboarding/envio";
import { estadoDoLink, linkAceitaEscrita, recusaDeEscrita, respostaDeEnviado, FRASE_EXPIRADO, type LinhaDoLink } from "@/lib/onboarding/link";
import { createClient } from "@supabase/supabase-js";
import { encryptVault } from "@/lib/crypto/vault";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { getServerUser } from "@/lib/supabase/auth-server";
import { csSendGroupText } from "@/lib/cs/notify";
import { dispararLinkDoPortal } from "@/lib/portal/link-automatico";
import { dispararPastaDoCliente, dispararSincroniaSeTemPasta } from "@/lib/drive/sincronizar-pasta";
import { espelharCadastroNoCofre } from "@/lib/onboarding/espelho-server";
import { COLUNAS_RASCUNHO_ESPELHO } from "@/lib/onboarding/espelho";
import { enviarBoasVindas, type ResultadoBoasVindas } from "@/lib/email/boas-vindas";
import {
  itensOnboardingPara, nichoValido, pacoteValido, prazoEm, tarefasDaConversao, PROXIMA_ACAO_CONVERSAO,
} from "@/lib/clients/conversao";

/**
 * Grupo de CADASTRO. Os avisos de onboarding (handoff do comercial, cadastro concluído, cliente
 * ativado) iam pro grupo da equipe, misturados com cobrança de arte e pauta — e cadastro tem
 * público próprio, que é quem confere e ativa (pedido do Roberto, 04/08).
 *
 * Sem o grupo configurado, volta pro interno: perder o aviso seria pior que mandar no lugar
 * menos ideal.
 */
function jidCadastro(): string | undefined {
  return process.env.CS_CADASTRO_GROUP_JID || process.env.CS_INTERNAL_GROUP_JID;
}

/** Endereço público do painel (o mesmo do link da ficha no aviso de cadastro concluído). */
function baseDoPainel(): string {
  return process.env.NEXT_PUBLIC_PORTAL_DOMAIN || process.env.NEXT_PUBLIC_SITE_URL || "https://painel.lonemidia.com";
}
import { montarNotaHandoff, montarMensagemGrupoHandoff, blocoDoLinkDeCadastro, mensagemLinkDeCadastro } from "@/lib/cs/handoff";
import { randomBytes } from "crypto";
import { PAPEIS_COMERCIAL } from "@/lib/crm/acesso";
import { leadSourceDaOrigem } from "@/lib/crm/origem-cliente";

/** Token de onboarding forte (128 bits) — não enumerável. */
function newOnboardingToken(): string {
  return `ob-${randomBytes(16).toString("hex")}`;
}

// Ações do PORTAL EXTERNO do cliente (sem login) — autenticadas pelo token de
// onboarding. Todas as outras ações do POST são administrativas e exigem admin logado.
const PUBLIC_ONBOARDING_ACTIONS = ACOES_PUBLICAS_DO_CADASTRO;
const GESTAO_ONBOARDING_ACTIONS = new Set(["approve", "provision", "reject"]);

const supabaseUrl = process.env.SUPABASE_INTERNAL_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://supabase-kong-1:8000";
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const supabase = createClient(supabaseUrl, supabaseKey);

// Encrypta senha antes de persistir. Se VAULT_KEY não estiver configurada (ambiente sem env),
// loga warning e deixa passar plaintext — não queremos bloquear onboarding por config errada.
function safeEncrypt(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return encryptVault(value);
  } catch (err) {
    console.error("[onboarding] encryptVault failed, persisting plaintext:", err);
    return value;
  }
}

/**
 * Portão das escritas PÚBLICAS do cadastro (auto_save, submit, remover_doc): o link tem que existir e
 * ainda não ter sido enviado (01/12/2026 — antes, o link enviado seguia aceitando reescrita).
 * Devolve a resposta de recusa, ou null quando pode gravar.
 */
async function recusaDoLinkPublico(token: string): Promise<NextResponse | null> {
  const { data, error } = await supabase
    .from("client_onboarding_submissions").select("status, submitted_at").eq("token", token).maybeSingle();
  if (error) {
    console.error("[onboarding] leitura do link falhou:", error.message);
    return NextResponse.json({ error: "Não consegui validar o link de cadastro agora. Seus dados continuam aqui — tente de novo em instantes." }, { status: 503 });
  }
  if (!data) return NextResponse.json({ error: "Link de cadastro inválido ou expirado." }, { status: 404 });
  const linha = data as unknown as LinhaDoLink;
  if (!linkAceitaEscrita(linha)) {
    const r = recusaDeEscrita(linha);
    return NextResponse.json(r.corpo, { status: r.status });
  }
  return null;
}

// GET — Fetch submission by token (public, used by onboarding page)
// SEGURANÇA: a SENHA nunca sai. Antes o select("*") mandava as creds (cifradas, mas 1 legada em
// plaintext) pra qualquer portador do token; a allowlist fecha isso.
// 21/10/2026 (auditoria de erro recuperável, 1.1): o login e o status de cada acesso passam a voltar
// — sem eles, recarregar a página apagava o que o cliente tinha mandado. As colunas de senha são
// lidas só para dizer "senha já recebida" e saem da resposta em paraPaginaPublica.
const ONBOARDING_PUBLIC_COLS =
  "id, client_id, token, status, submitted_at, created_at, contact_name, contact_cpf, contact_email, " +
  "contact_whatsapp, company_phone, contact_phone, instagram_user, nome_fantasia, razao_social, cnpj, nicho, endereco_rua, endereco_numero, endereco_complemento, endereco_bairro, " +
  "endereco_cidade, endereco_estado, endereco_cep, doc_contrato_social, doc_identidade, doc_logo, " +
  "notes, meta_login, meta_status, instagram_login, instagram_status, google_login, google_status, " +
  "faturamento_faixa, porte_receita, cnae_principal, " +
  "cnae_descricao, situacao_cadastral, receita_consultada_em, clients(name, industry, service_type)";

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token");
  if (!token) return NextResponse.json({ error: "Token required" }, { status: 400 });

  const { data, error } = await supabase
    .from("client_onboarding_submissions")
    .select(`${ONBOARDING_PUBLIC_COLS}, ${COLUNAS_SENHA.join(", ")}`)
    .eq("token", token)
    .maybeSingle();

  // 24/10/2026 (item 1.9): erro do banco (deploy, rede interna) virava "Link inválido" e o cliente
  // desistia de um link bom. Agora falha é 503 ("não consegui abrir agora", com tentar de novo) e só
  // o token que não existe é 404.
  if (error) {
    console.error("[onboarding GET] leitura do cadastro falhou:", error.message);
    return NextResponse.json({ error: "Não consegui abrir o seu cadastro agora. Tente de novo em instantes." }, { status: 503 });
  }
  if (!data) return NextResponse.json({ error: "Link inválido ou expirado." }, { status: 404 });
  // 01/12/2026 (auditoria de segurança): cadastro ENVIADO não devolve mais os dados (CPF, endereço,
  // documentos, logins) — só o status. Passado o prazo depois do envio, nem isso (lib/onboarding/link.ts).
  const linha = data as unknown as LinhaDoLink;
  const estado = estadoDoLink(linha);
  if (estado === "expirado") return NextResponse.json({ error: FRASE_EXPIRADO, codigo: "expirado" }, { status: 410 });
  if (estado === "enviado") return NextResponse.json(respostaDeEnviado(linha));
  const publico = paraPaginaPublica(data as unknown as Record<string, unknown>);

  return NextResponse.json(publico);
}

// POST — Handle all onboarding actions
export async function POST(req: NextRequest) {
  const body = await req.json();

  // Ações administrativas (criar rascunho, gerar link, aprovar, rejeitar) exigem
  // usuário LOGADO. As do portal do cliente (PUBLIC_ONBOARDING_ACTIONS) seguem pelo token.
  if (!PUBLIC_ONBOARDING_ACTIONS.has(body.action)) {
    const user = await getServerUser(req);
    if (!user) {
      return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
    }
  }
  // Aprovar, provisionar e rejeitar mexem na carteira (rejeitar APAGA): só gestão. Estar logado
  // não basta — designer ou SDR chamando a rota direto apagava qualquer cliente.
  if (GESTAO_ONBOARDING_ACTIONS.has(body.action)) {
    const gate = await requireRole(req, GESTAO);
    if (gate instanceof NextResponse) return gate;
  }
  // Conversão de um lead do comercial: o servidor lê o lead e o histórico da negociação — só quem
  // entra no comercial (lib/crm/acesso.ts).
  if (body.action === "generate_link_with_draft" && body.leadId) {
    const gate = await requireRole(req, PAPEIS_COMERCIAL);
    if (gate instanceof NextResponse) return gate;
  }

  // ─── Generate link WITH draft client (main flow from modal / conversão Ganho→Cliente do CRM) ───
  if (body.action === "generate_link_with_draft") {
    // Handoff comercial→CS: se veio de um lead GANHO do CRM (body.leadId), o servidor RE-LÊ o lead
    // (fonte de verdade — não confia no client) e o seu histórico, pra carregar o contexto da venda
    // pro cliente novo em vez de jogar tudo fora.
    let lead: Record<string, unknown> | null = null;
    let atividades: Array<{ tipo: string; texto: string; created_at?: string | null }> = [];
    if (body.leadId) {
      const { data: l } = await supabase.from("crm_leads").select("*").eq("id", body.leadId).maybeSingle();
      lead = l ?? null;
      if (lead) {
        const { data: acts } = await supabase.from("crm_lead_activities")
          .select("tipo, texto, created_at").eq("lead_id", body.leadId)
          .order("created_at", { ascending: false }).limit(12);
        atividades = (acts as typeof atividades) ?? [];
      }
    }

    // GANHO → ONBOARDING CERTO (Leva 7C, N27). Vindo do CRM: um lead vira UM cliente, e o pacote e o
    // ramo são escolhidos na conversão (antes nascia sempre Lone Growth / "Outro").
    if (body.leadId) {
      if (!lead) return NextResponse.json({ error: "Lead não encontrado." }, { status: 404 });
      const { data: ja } = await supabase.from("clients").select("id, name, nome_fantasia")
        .eq("source_lead_id", body.leadId).limit(1).maybeSingle();
      if (ja) {
        return NextResponse.json({
          error: `Este lead já virou cliente (${(ja.nome_fantasia as string) || (ja.name as string)}).`,
          clientId: ja.id, jaConvertido: true,
        }, { status: 409 });
      }
      if (!pacoteValido(body.serviceType)) return NextResponse.json({ error: "Escolha o pacote contratado." }, { status: 400 });
      if (body.nicho != null && !nichoValido(body.nicho)) return NextResponse.json({ error: "Ramo (nicho) inválido." }, { status: 400 });
    }

    // 1. Create draft client (invisible to main app) — enriquecido com o que o comercial já coletou.
    const { data: client, error: clientErr } = await supabase.from("clients").insert({
      name: body.name,
      nome_fantasia: body.name,
      contact_name: body.contactName || (lead?.contato_nome as string) || null,
      industry: body.industry ?? "Outro",
      service_type: body.serviceType ?? "lone_growth",
      status: "onboarding",
      draft_status: "pending_invite",
      attention_level: "medium",
      monthly_budget: 0,
      payment_method: "pix",
      ...(nichoValido(body.nicho) ? { nicho: body.nicho } : {}),
      ...(lead ? {
        phone: (lead.telefone as string) || null,
        email: (lead.email as string) || null,
        // O canal do lead é texto ("Indicação"); a coluna é enum de 4 valores — gravar direto derrubava a conversão.
        lead_source: leadSourceDaOrigem(lead.origem as string | null),
        source_lead_id: lead.id as string,
      } : {}),
    }).select("id").maybeSingle();

    if (clientErr?.code === "23505" && lead) {
      // Dois cliques ao mesmo tempo: o índice único (migration 20260926100000) segurou o segundo.
      return NextResponse.json({ error: "Este lead já virou cliente.", jaConvertido: true }, { status: 409 });
    }
    if (clientErr || !client) {
      return NextResponse.json({ error: clientErr?.message ?? "Falha ao criar rascunho" }, { status: 500 });
    }

    // 2. Generate onboarding token
    const token = newOnboardingToken();
    const { error: subErr } = await supabase.from("client_onboarding_submissions").insert({
      client_id: client.id,
      token,
      status: "pending",
    });

    if (subErr) {
      // Sem o link, o rascunho ficaria órfão: a nova tentativa daria "este lead já virou cliente" e nenhum link
      // sairia nunca (28/10/2026). Desfaz o rascunho que acabou de nascer e pede para tentar de novo.
      await supabase.from("clients").delete().eq("id", client.id).eq("draft_status", "pending_invite");
      return NextResponse.json({ error: `Não consegui criar o link de cadastro (${subErr.message}). Nada ficou gravado — tente de novo.` }, { status: 500 });
    }
    const urlCadastro = `${baseDoPainel()}/onboarding/${token}`;
    const nomeDoCadastro = String(body.name || lead?.empresa || lead?.contato_nome || "Cliente");
    const avisos: string[] = [];
    /** O envio ao grupo de cadastro que falha vira aviso na tela e sino — nunca some calado. */
    const conferirEnvio = async (env: { ok: boolean; error?: string } | null, oque: string) => {
      if (env?.ok) return;
      const motivo = env ? env.error ?? "o WhatsApp não confirmou" : "o grupo de cadastro não está configurado";
      avisos.push(`${oque} não foi para o grupo de cadastro (${motivo})`);
      await supabase.from("notifications").insert({
        type: "system", title: `${oque} não chegou ao grupo de cadastro`,
        body: `${nomeDoCadastro}: ${motivo}. O link é ${urlCadastro} — mande ao cliente por outro caminho.`,
        client_id: client.id,
      });
    };

    // 3. Handoff comercial→CS (só quando veio de um lead real): semeia a ficha da jornada com a nota do
    // comercial + a 1ª próxima ação (iniciar onboarding), e avisa o time no grupo interno do CS. Assim
    // o cliente não entra "pelado" no /jornada e ninguém começa no escuro. Best-effort (não trava a conversão).
    if (lead) {
      try {
        const leadHandoff = {
          empresa: lead.empresa as string, contato_nome: lead.contato_nome as string,
          telefone: lead.telefone as string, email: lead.email as string,
          origem: lead.origem as string, // sem valor: a nota vai para a ficha que a equipe lê (lib/cs/handoff.ts)
          responsavel: lead.responsavel as string, observacoes: lead.observacoes as string,
        };
        await supabase.from("client_journey").upsert({
          client_id: client.id,
          proxima_acao: PROXIMA_ACAO_CONVERSAO,
          notas: montarNotaHandoff(leadHandoff, atividades),
          updated_by: "🤝 handoff comercial",
          updated_at: new Date().toISOString(),
        }, { onConflict: "client_id" });

        // A passagem do comercial e o LINK DE CADASTRO numa mensagem só, no grupo de cadastro.
        const jid = jidCadastro();
        const env = jid
          ? await csSendGroupText(jid, `${montarMensagemGrupoHandoff(leadHandoff)}\n\n${blocoDoLinkDeCadastro(urlCadastro)}`, undefined,
            { origem: "onboarding-handoff", destino: "interno", clientId: client.id as string })
          : null;
        await conferirEnvio(env, "O link de cadastro");
      } catch (e) {
        console.error("[onboarding] handoff comercial→CS falhou (segue):", e);
        avisos.push(`a passagem do comercial falhou (${e instanceof Error ? e.message : "erro"})`);
      }

      // O cliente nasce com o checklist da frente que contratou e com as tarefas do grupo do WhatsApp
      // (nenhum fluxo cria grupo sozinho: vira tarefa do CS). Best-effort, como o handoff.
      try {
        const { data: existentes } = await supabase.from("onboarding_items").select("id").eq("client_id", client.id).limit(1);
        if (!existentes?.length) {
          const { error: eItens } = await supabase.from("onboarding_items").insert(
            itensOnboardingPara(body.serviceType).map((i) => ({ client_id: client.id, label: i.label, department: i.department, sort_order: i.sort_order, completed: false })));
          if (eItens) avisos.push(`checklist: ${eItens.message}`);
        }
        const nomeCliente = String(body.name || lead.empresa || lead.contato_nome || "Cliente");
        const hojeSP = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
        const { error: eTar } = await supabase.from("tasks").insert(tarefasDaConversao(nomeCliente).map((t) => ({
          title: t.title, client_id: client.id, client_name: nomeCliente,
          // assigned_to é NOT NULL: sem social escalado ainda, a tarefa vai para o papel (aparece "sem dono").
          assigned_to: "social", role: t.role, status: "pending", priority: t.priority,
          start_date: hojeSP, due_date: prazoEm(hojeSP, t.dias), description: t.description,
          created_by: (lead.responsavel as string) || "comercial",
        })));
        if (eTar) avisos.push(`tarefas: ${eTar.message}`);
      } catch (e) {
        avisos.push(e instanceof Error ? e.message : "erro");
      }
      if (avisos.length) console.error("[onboarding] conversão: parte do setup falhou (segue):", avisos.join(" · "));
      // Lead ganho virou cliente: já nasce com o link do portal, e o grupo de cadastro recebe (uma vez).
      dispararLinkDoPortal(client.id as string, "crm");
      return NextResponse.json({ token, url: `/onboarding/${token}`, clientId: client.id, avisos });
    }

    // Cadastro aberto fora do Comercial (23/10/2026): liga ao lead de mesmo nome, se for único, e avisa no sino.
    await ligarCadastroNovo(client.id as string);
    // E o link vai para o grupo de cadastro também (28/10/2026), como no caminho do Comercial.
    const jid = jidCadastro();
    const env = jid
      ? await csSendGroupText(jid, mensagemLinkDeCadastro(nomeDoCadastro, urlCadastro), undefined,
        { origem: "onboarding-link", destino: "interno", clientId: client.id as string })
      : null;
    await conferirEnvio(env, "O link de cadastro");
    return NextResponse.json({ token, url: `/onboarding/${token}`, clientId: client.id, ...(avisos.length ? { avisos } : {}) });
  }

  // ─── Generate link for an existing client ───
  // ── LINK PARA COMPLETAR UM CADASTRO QUE JÁ EXISTE ────────────────────────
  //
  // 39 dos 50 clientes ativos nunca passaram pelo formulário. Mandar a eles o formulário inteiro
  // seria pedir a um cliente de um ano que digite de novo tudo o que já temos — e a taxa de
  // resposta disso é previsível.
  //
  // Aqui a submissão nasce PRÉ-PREENCHIDA com o que já sabemos, documentos inclusive. O cliente
  // abre o link, vê os próprios dados e completa só o buraco.
  if (body.action === "gerar_link_completar") {
    if (!body.clientId) return NextResponse.json({ error: "clientId é obrigatório" }, { status: 400 });

    const { data: cli } = await supabase.from("clients").select("*").eq("id", body.clientId).maybeSingle();
    if (!cli) return NextResponse.json({ error: "cliente não encontrado" }, { status: 404 });

    // Já existe um link aberto? Devolve o mesmo. Gerar um segundo faria dois links vivos para o
    // mesmo cliente, e o que ele preenchesse no primeiro se perderia.
    const { data: aberta } = await supabase
      .from("client_onboarding_submissions")
      .select("token")
      .eq("client_id", body.clientId).eq("status", "pending")
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (aberta?.token) {
      return NextResponse.json({ token: aberta.token, url: `/onboarding/${aberta.token}`, reaproveitado: true });
    }

    const { preencherDoCliente } = await import("@/lib/clients/completude");
    const token = newOnboardingToken();
    const { error } = await supabase.from("client_onboarding_submissions").insert({
      client_id: body.clientId,
      token,
      status: "pending",
      ...preencherDoCliente(cli as Record<string, unknown>),
    });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ token, url: `/onboarding/${token}` });
  }

  if (body.action === "generate_link") {
    const token = newOnboardingToken();
    const { error } = await supabase.from("client_onboarding_submissions").insert({
      client_id: body.clientId,
      token,
      status: "pending",
    });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ token, url: `/onboarding/${token}` });
  }

  // ─── Remover um arquivo enviado (cliente errou o arquivo) ───
  // Roberto (21/10/2026): "enviei o cartão CNPJ no campo do logo, errei, e não tem opção de enviar
  // outro". Tira a url do rascunho E da ficha (o upload já grava direto em clients); o arquivo fica no
  // storage, só deixa de ser usado. Ver docs/regras/erro-recuperavel.md.
  if (body.action === "remover_doc") {
    const { token: t, campo, url } = body as { token?: string; campo?: string; url?: string };
    const CAMPOS_DOC = ["doc_logo", "doc_contrato_social", "doc_identidade"];
    if (!t || typeof campo !== "string" || !CAMPOS_DOC.includes(campo) || typeof url !== "string" || !url) {
      return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
    }
    const { data: subRow } = await supabase.from("client_onboarding_submissions")
      .select("id, client_id, status, submitted_at, doc_logo, doc_contrato_social, doc_identidade").eq("token", t).maybeSingle();
    if (!subRow) return NextResponse.json({ error: "Link de cadastro inválido." }, { status: 404 });
    // Cadastro já enviado não muda mais pelo link (01/12/2026).
    if (!linkAceitaEscrita(subRow as unknown as LinhaDoLink)) {
      const r = recusaDeEscrita(subRow as unknown as LinhaDoLink);
      return NextResponse.json(r.corpo, { status: r.status });
    }
    const subDoc = subRow as unknown as Record<string, unknown>;
    const tirar = (valor: unknown) => removerDocDaLista(valor as string | null, url);
    const valor = tirar(subDoc[campo]);
    const { error: eSub } = await supabase.from("client_onboarding_submissions").update({ [campo]: valor }).eq("id", subDoc.id as string);
    if (eSub) return NextResponse.json({ error: eSub.message }, { status: 500 });
    if (subDoc.client_id) {
      const { data: cli } = await supabase.from("clients").select("doc_logo, doc_contrato_social, doc_identidade").eq("id", subDoc.client_id as string).maybeSingle();
      const atual = (cli as unknown as Record<string, unknown> | null)?.[campo];
      if (listaDocs(atual as string | null).includes(url)) {
        await supabase.from("clients").update({ [campo]: tirar(atual) }).eq("id", subDoc.client_id as string);
        // Já tem pasta no Drive: o arquivo removido sai de Documentos também (vai para a lixeira do Drive).
        dispararSincroniaSeTemPasta(subDoc.client_id as string, "documento");
      }
    }
    return NextResponse.json({ ok: true, valor });
  }

  // ─── Auto-save draft (debounced from client) ───
  if (body.action === "auto_save") {
    const { token: t, ...fields } = body;
    if (!t || typeof t !== "string") return NextResponse.json({ error: "Token required" }, { status: 400 });
    // Depois de enviado, o rascunho não aceita mais nada (01/12/2026).
    const recusa = await recusaDoLinkPublico(t);
    if (recusa) return recusa;
    const { error: autoSaveErr } = await supabase.from("client_onboarding_submissions").update({
      contact_name: fields.contactName || null,
      contact_cpf: fields.contactCpf || null,
      contact_whatsapp: fields.contactWhatsapp || null,
      contact_email: fields.contactEmail || null,
      nome_fantasia: fields.nomeFantasia || null,
      razao_social: fields.razaoSocial || null,
      company_phone: fields.companyPhone || null,
      contact_phone: fields.contactPhone || null,
      instagram_user: fields.instagramUser || null,
      cnpj: fields.cnpj || null,
      nicho: fields.nicho || null,
      faturamento_faixa: faixaValida(fields.faturamentoFaixa) ? fields.faturamentoFaixa : null,
      endereco_rua: fields.enderecoRua || null,
      endereco_numero: fields.enderecoNumero || null,
      endereco_complemento: fields.enderecoComplemento || null,
      endereco_bairro: fields.enderecoBairro || null,
      endereco_cidade: fields.enderecoCidade || null,
      endereco_estado: fields.enderecoEstado || null,
      endereco_cep: fields.enderecoCep || null,
      // Login, senha e status: senha em branco = "não mexer"; login vazio e "Preencher" só valem
      // quando a página restaurou os acessos (lib/onboarding/acessos.ts — recarregar apagava, 21/10).
      ...acessosDoRascunho(fields, { restaurados: fields.acessosRestaurados === true, cifrar: safeEncrypt }),
      doc_contrato_social: fields.docContratoSocial || null,
      doc_identidade: fields.docIdentidade || null,
      doc_logo: fields.docLogo || null,
      notes: fields.notes || null,
    // A trava também na própria escrita: um envio no meio do caminho não é sobrescrito pelo rascunho.
    }).eq("token", t).neq("status", "submitted");
    if (autoSaveErr) {
      console.error("[onboarding/auto_save] update failed:", autoSaveErr);
      return NextResponse.json({ error: autoSaveErr.message }, { status: 500 });
    }
    // O que já foi digitado vai para a FICHA agora, sem esperar o "Enviar" (que trava sem logo e
    // contrato social) — ver lib/onboarding/sincronia.ts. Falha aqui não derruba o rascunho.
    const sinc = await sincronizarRascunho({ token: t });
    if (sinc.erro) console.error("[onboarding/auto_save] ficha não sincronizou:", sinc.erro);
    return NextResponse.json({ ok: true });
  }

  // ─── Submit onboarding form (client action from external portal) ───
  if (body.action === "submit") {
    const { token, ...formData } = body;

    // O cliente vem do REGISTRO do token, nunca do corpo: antes, um token qualquer + o UUID de outro
    // cliente reescrevia o cadastro dele (nome, CNPJ, contatos, senhas) sem login nenhum.
    if (typeof token !== "string" || !token) {
      return NextResponse.json({ error: "Link de cadastro inválido." }, { status: 400 });
    }
    // Os acessos já guardados vêm junto para conferir o par login + senha (item 1.6). Ficam só aqui.
    const { data: sub, error: subErr } = await supabase
      .from("client_onboarding_submissions")
      .select(["id", "client_id", "status", "submitted_at", ...ACESSOS.flatMap((a) => [a.login, a.senha, a.status])].join(", "))
      .eq("token", token)
      .maybeSingle<Record<string, unknown>>();
    if (subErr) {
      console.error("[onboarding submit] leitura do cadastro falhou:", subErr.message);
      return NextResponse.json({ error: "Não consegui validar o link de cadastro agora. Seus dados continuam aqui — tente de novo em instantes." }, { status: 503 });
    }
    if (!sub) return NextResponse.json({ error: "Link de cadastro inválido ou expirado." }, { status: 404 });
    // Cadastro já enviado não é reenviado pelo link (01/12/2026): antes o reenvio regravava a ficha por
    // cima do que a equipe conferiu. Para corrigir, a equipe gera um link novo.
    if (!linkAceitaEscrita(sub as LinhaDoLink)) {
      const r = recusaDeEscrita(sub as LinhaDoLink);
      return NextResponse.json(r.corpo, { status: r.status });
    }
    const clientId: string | null = (sub.client_id as string | null) ?? null;

    // ── Integrity gate: re-validate required fields server-side (defense vs DevTools bypass) ──
    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.contactEmail || "");
    const phoneDigits = (formData.contactWhatsapp || "").replace(/\D/g, "");
    const cnpjDigits = (formData.cnpj || "").replace(/\D/g, "");
    const cepDigits = (formData.enderecoCep || "").replace(/\D/g, "");
    const missing: string[] = [];
    if (!formData.nomeFantasia?.trim()) missing.push("Nome Fantasia");
    if (!formData.contactName?.trim()) missing.push("Nome do Responsavel");
    if (!emailOk) missing.push("E-mail");
    if (phoneDigits.length < 10) missing.push("WhatsApp");
    if (cnpjDigits.length !== 14) missing.push("CNPJ");
    if (cepDigits.length !== 8) missing.push("CEP");
    if (!formData.enderecoRua?.trim()) missing.push("Rua");
    if (!formData.enderecoBairro?.trim()) missing.push("Bairro");
    if (!formData.enderecoCidade?.trim()) missing.push("Cidade");
    if (!formData.docLogo) missing.push("Logotipo");
    if (!formData.docContratoSocial) missing.push("Contrato Social");
    if (missing.length > 0) {
      return NextResponse.json({
        error: `Faltam campos obrigatórios: ${missing.join(", ")}. Eles são essenciais para o contrato e a ativação da conta.`,
      }, { status: 400 });
    }
    // Login sem senha (ou senha sem login) não passa: o time recebia o par pela metade (item 1.6). A
    // página já trava na etapa; isto segura aba antiga.
    const faltasAcesso = faltasNosAcessosDoEnvio(formData, sub, formData.acessosRestaurados === true);
    if (faltasAcesso.length) {
      return NextResponse.json({
        error: `${faltasAcesso.join("; ")}. Volte em Acessos e complete, ou escolha "Não tenho".`,
      }, { status: 400 });
    }

    // Update the submission record — e devolve a linha FINAL: é dela que a ficha sai (inclusive login e
    // senha que o auto_save guardou antes de a página recarregar e que não voltam no corpo).
    const { data: linhaFinal, error } = await supabase
      .from("client_onboarding_submissions")
      .update({
        contact_name: formData.contactName,
        contact_cpf: formData.contactCpf,
        contact_whatsapp: formData.contactWhatsapp,
        contact_email: formData.contactEmail || null,
        nome_fantasia: formData.nomeFantasia || null,
        razao_social: formData.razaoSocial || null,
        company_phone: formData.companyPhone || null,
        contact_phone: formData.contactPhone || null,
        instagram_user: formData.instagramUser || null,
        cnpj: formData.cnpj || null,
        nicho: formData.nicho || null,
        faturamento_faixa: faixaValida(formData.faturamentoFaixa) ? formData.faturamentoFaixa : null,
        endereco_rua: formData.enderecoRua || null,
        endereco_numero: formData.enderecoNumero || null,
        endereco_complemento: formData.enderecoComplemento || null,
        endereco_bairro: formData.enderecoBairro || null,
        endereco_cidade: formData.enderecoCidade || null,
        endereco_estado: formData.enderecoEstado || null,
        endereco_cep: formData.enderecoCep || null,
        // Mesma regra do auto_save (lib/onboarding/acessos.ts): senha em branco = "não mexer"; login
        // vazio só apaga quando a página tinha restaurado os acessos.
        ...acessosDoRascunho(formData, { restaurados: formData.acessosRestaurados === true, cifrar: safeEncrypt }),
        doc_contrato_social: formData.docContratoSocial || null,
        doc_identidade: formData.docIdentidade || null,
        doc_logo: formData.docLogo || null,
        // A observação do CLIENTE mora aqui (a tela de Pendentes mostra como "Observações do Cliente").
        notes: formData.notes || null,
        status: "submitted",
        submitted_at: new Date().toISOString(),
      })
      .eq("id", sub.id as string)
      .neq("status", "submitted")
      .select(COLUNAS_DO_ENVIO)
      .maybeSingle();

    // 24/10/2026 (item 1.10): o texto cru do Postgres ia para a tela do cliente. O detalhe fica no log.
    if (error) {
      console.error("[onboarding submit] gravação do cadastro falhou:", error.message);
      return NextResponse.json({ error: "Não consegui salvar o cadastro agora. Seus dados continuam aqui — tente de novo em instantes." }, { status: 500 });
    }
    if (!linhaFinal) return NextResponse.json({ error: "Não consegui salvar o cadastro agora. Seus dados continuam aqui — tente de novo." }, { status: 500 });
    const linha = linhaFinal as unknown as Record<string, unknown>;
    const observacao = observacaoDoCliente(linha.notes);

    // Move draft client to awaiting_approval + leva o cadastro para a ficha (clients)
    if (clientId) {
      const { data: clientRow } = await supabase.from("clients").select("name, nome_fantasia, draft_status").eq("id", clientId).maybeSingle();
      const clientName = formData.nomeFantasia || clientRow?.nome_fantasia || clientRow?.name || formData.contactName || "Cliente";

      // Só o que veio PREENCHIDO vai para a ficha; vazio não apaga e `notes` (nota interna do time)
      // nunca é tocado — antes o envio apagava os logins da equipe e trocava as notas pela
      // observação do cliente (auditoria 21/10/2026, 1.2; regra em lib/onboarding/envio.ts).
      const { error: eFicha } = await supabase.from("clients").update({
        // Cliente já ativo completando o cadastro (draft_status nulo) continua ativo: voltar pra
        // "aguardando aprovação" o tirava da carteira, dos relatórios e do cockpit.
        ...(clientRow?.draft_status ? { draft_status: "awaiting_approval" } : {}),
        ...fichaDoEnvio(linha),
      }).eq("id", clientId);
      // O cliente já está salvo no rascunho; a falha na ficha não pode virar silêncio para a equipe.
      if (eFicha) console.error("[onboarding submit] ficha não atualizada:", eFicha.message);

      // Cliente JÁ ativo: a senha nova tem que chegar ao cofre que o social usa (achado A, 24/10/2026 —
      // só o approve copiava, e nenhuma tela chama o approve). Cadastro novo espelha na ativação.
      const jaAtivo = !!clientRow && !clientRow.draft_status;
      const espelho = jaAtivo ? await espelharCadastroNoCofre(clientId, linha, { usarFicha: !eFicha }) : null;
      if (espelho && !espelho.ok) console.error("[onboarding submit] cofre do social não recebeu:", espelho.erro);

      // Cadastro preenchido: liga ao lead do Comercial (se ainda não) e avisa se sobrou rascunho duplicado.
      if (clientId) await aoConcluirCadastro(clientId);

      // Cadastro completo: a pasta do cliente no Drive da Lone (Documentos + Fotos e Vídeos) nasce agora,
      // depois de responder. O grupo de cadastro recebe os dois links — ou a falha (lib/drive/sincronizar-pasta.ts).
      if (clientId) dispararPastaDoCliente(clientId, "cadastro");

      // Send notification to admins
      await supabase.from("notifications").insert({
        type: "system",
        title: "Novo cadastro pendente",
        body: `${clientName} finalizou o formulario de onboarding e aguarda revisao.`
          + (eFicha ? ` ATENÇÃO: os dados não foram copiados para a ficha (${eFicha.message}) — confira em Cadastros Pendentes.` : "")
          + (espelho && !espelho.ok ? ` ATENÇÃO: a senha não chegou ao cofre do social (${espelho.erro}) — confira o cofre na ficha.` : ""),
        client_id: clientId,
      });

      // Auto-create timeline entry — com a observação do cliente, que não vai mais para as notas
      // internas: é aqui (linha do tempo da ficha) que a equipe a vê quando o cliente já é ativo.
      await supabase.from("timeline_entries").insert({
        client_id: clientId,
        type: "onboarding",
        actor: formData.contactName || "Cliente",
        description: `${clientName} preencheu o formulario de onboarding externo.`
          + (observacao ? ` Observação do cliente: “${observacao}”` : ""),
        timestamp: new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }),
      });

      // Aviso IMEDIATO no grupo interno: cliente concluiu o cadastro (100%). Marca o time se já
      // escalado (social/designer/tráfego) pra eles já se prepararem; senão, avisa o grupo pra revisar.
      try {
        const { data: cli } = await supabase.from("clients")
          .select("assigned_social, assigned_designer, assigned_traffic")
          .eq("id", clientId).maybeSingle();
        const time = [
          cli?.assigned_social ? `social *${cli.assigned_social}*` : null,
          cli?.assigned_designer ? `designer *${cli.assigned_designer}*` : null,
          cli?.assigned_traffic ? `tráfego *${cli.assigned_traffic}*` : null,
        ].filter(Boolean).join(" · ");
        const jid = jidCadastro();
        if (jid) {
          // OFERECE O CONTRATO NA HORA. Os dados que ele precisa (CNPJ, endereço, representante)
          // acabaram de ser preenchidos — é o momento em que gerar custa menos. Só faltam os três
          // números comerciais, que são decisão do Roberto e não existem no cadastro.
          // O LINK DIRETO. Roberto (10/09): "poderia ter vindo com o link já do cadastro do
          // cliente, iria adiantar muito." Mandar o caminho por extenso ("Clientes → Cadastros
          // Pendentes → Revisar") obriga a pessoa a navegar até achar — e o id do cliente já está
          // aqui na mão.
          const base = process.env.NEXT_PUBLIC_PORTAL_DOMAIN
            || process.env.NEXT_PUBLIC_SITE_URL
            || "https://painel.lonemidia.com";
          const linkFicha = `${base}/clients/${clientId}`;
          // 28/10/2026: com venda no Comercial, o valor já entra no contrato — o grupo só diz o vencimento (e o
          // valor nunca aparece aqui: número da agência não vai em mensagem de grupo).
          const { valorDaVenda } = await import("@/lib/contracts/valor-da-venda");
          const venda = clientId ? await valorDaVenda(clientId) : null;
          const oferta = venda
            ? `📄 *Quer que eu gere o contrato?* O valor combinado no Comercial já entra — me manda só o *dia de vencimento* `
              + `— ex: _"gera o contrato: dia 10"_.\n`
            : `📄 *Quer que eu gere o contrato?* Me manda *valor mensal e dia de vencimento* `
              + `— ex: _"gera o contrato: 2500, dia 10"_ — que eu monto com os dados que ele preencheu.\n`;
          const msg = `🎉 *${clientName}* concluiu o cadastro do onboarding (100%)!\n`
            + `${time ? `Time: ${time} — já podem se preparar.\n` : ""}`
            + `${observacao ? `📝 Observação do cliente: “${observacao}”\n` : ""}`
            + `\n👉 ${linkFicha}\n`
            + `Falta revisar e ativar em *Clientes → Cadastros Pendentes* (botão "Revisar").\n\n`
            + oferta
            + `_Vigência é a padrão: ciclos de 3 meses com renovação automática. Se for teste de prazo fechado, diga "teste de 1 mês"._`;
          // Fire-and-forget: não segura a resposta ao cliente (Evolution pode levar até ~21s no pior
          // caso). O servidor Node é persistente (VPS), então o envio completa em background.
          // O envio que volta "não saiu" (sem exceção) também vira sino — antes só a exceção era vista.
          const sinoSeFalhar = async (motivo: string) => {
            console.error("[onboarding submit] aviso no grupo falhou:", motivo);
            await supabase.from("notifications").insert({
              type: "system", title: "Cadastro concluído sem aviso no grupo",
              body: `${clientName} concluiu o cadastro, mas o aviso não chegou ao grupo de cadastro (${motivo}). Revise em Cadastros Pendentes.`,
              client_id: clientId,
            });
          };
          void csSendGroupText(jid, msg, undefined, { origem: "contrato-oferta-aviso", destino: "interno", clientId: clientId, prioridade: "info" })
            .then((env) => (env.ok || env.incerto ? undefined : sinoSeFalhar(env.error ?? "o WhatsApp recusou")))
            .catch((e) => sinoSeFalhar(e instanceof Error ? e.message : "erro"));
          // Registra DE QUEM é a oferta. Sem isso, responder "1797, dia 10" não tem cliente:
          // quem responde uma pergunta não repete o assunto, e o agente ficava mudo.
          void import("@/lib/contracts/oferta")
            .then((m) => m.registrarOferta(jid, clientId, clientName))
            .catch((e) => console.error("[onboarding submit] oferta não registrada:", e));
        }
      } catch (e) {
        console.error("[onboarding submit] aviso no grupo falhou:", e);
      }
    }

    return NextResponse.json({ success: true });
  }

  // ─── Approve client (admin action) ───
  if (body.action === "approve") {
    const { clientId } = body;

    // Get client data
    const { data: clientRow } = await supabase.from("clients").select("name, nome_fantasia, service_type, assigned_traffic, assigned_social, assigned_designer").eq("id", clientId).maybeSingle();
    const clientName = clientRow?.nome_fantasia || clientRow?.name || "Cliente";
    const serviceType = clientRow?.service_type ?? "lone_growth";

    // Fetch latest submission to sync any remaining data
    const { data: subRow } = await supabase
      .from("client_onboarding_submissions")
      .select("*")
      .eq("client_id", clientId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    // Clear draft_status + sync all submission data to client record. Mesma regra do envio
    // (lib/onboarding/envio.ts): só o preenchido vai. Antes daqui saía também `notes` — a observação
    // do cliente por cima das notas internas do time (auditoria 21/10/2026, 1.2).
    const updatePayload: Record<string, unknown> = { draft_status: null };
    if (subRow) Object.assign(updatePayload, fichaDoEnvio(subRow as Record<string, unknown>));

    const { error } = await supabase.from("clients").update(updatePayload).eq("id", clientId);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    // Virou cliente: link do portal + aviso no grupo de cadastro (uma vez só, mesmo se aprovar de novo).
    dispararLinkDoPortal(clientId, "aprovacao");
    // E a pasta do Drive, se o fim do cadastro não conseguiu criar (já existindo, só põe em dia).
    dispararPastaDoCliente(clientId, "aprovacao");

    // ESPELHA A SENHA NO COFRE DO SOCIAL. Aqui era o vazamento: a ativação gravava a senha só em
    // `clients` (criptografada, só admin lê) e o social/gestor ficavam sem — "é como se não
    // existisse, mas no painel admin tem".
    // 24/10/2026 (achado B): o comentário dizia "valores em TEXTO", mas o rascunho guarda a senha JÁ
    // CIFRADA (auto_save/submit cifram) e espelharNoCofre cifra de novo — o social veria texto
    // ilegível. Agora a senha é decifrada antes (lib/onboarding/espelho.ts).
    const cofre = await espelharCadastroNoCofre(clientId, (subRow as unknown as Record<string, unknown> | null) ?? null);
    if (!cofre.ok) console.error("[onboarding approve] espelho do cofre falhou:", cofre.erro);

    // Generate onboarding checklist items based on service type
    // Checklist por frente contratada — a lista mora em lib/clients/conversao.ts (a conversão do CRM usa a mesma).
    const items = itensOnboardingPara(serviceType);

    // Check if onboarding items already exist
    const { data: existing } = await supabase.from("onboarding_items").select("id").eq("client_id", clientId).limit(1);
    if (!existing || existing.length === 0) {
      await supabase.from("onboarding_items").insert(
        items.map((item) => ({ client_id: clientId, label: item.label, department: item.department, sort_order: item.sort_order, completed: false }))
      );
    }

    // Notify assigned team members
    const assigned = [clientRow?.assigned_traffic, clientRow?.assigned_social, clientRow?.assigned_designer].filter(Boolean);
    if (assigned.length > 0) {
      await supabase.from("notifications").insert({
        type: "system",
        title: "Novo Projeto",
        body: `Voce foi escalado para a conta ${clientName}. Verifique o onboarding e inicie o setup.`,
        client_id: clientId,
      });
      // Aviso no WhatsApp do grupo interno, nomeando o time escalado (social/designer/tráfego) —
      // é o momento em que eles devem começar o setup deste cliente.
      try {
        const jid = jidCadastro();
        const timeAtivo = [
          clientRow?.assigned_social ? `social *${clientRow.assigned_social}*` : null,
          clientRow?.assigned_designer ? `designer *${clientRow.assigned_designer}*` : null,
          clientRow?.assigned_traffic ? `tráfego *${clientRow.assigned_traffic}*` : null,
        ].filter(Boolean).join(" · ");
        if (jid && timeAtivo) {
          await csSendGroupText(jid, `✅ *${clientName}* ativado e escalado!\n${timeAtivo} — bora começar o setup deste cliente. 🚀`,
            undefined, { origem: "onboarding-ativado", destino: "interno", prioridade: "urgente" });
        }
      } catch (e) {
        console.error("[onboarding setup] aviso ao time falhou:", e);
      }
    }

    // E-mail de boas-vindas pela função interna (24/10/2026, item 3.9): o fetch na própria API ia
    // sem login, levava 401 calado e a tela dizia que tinha ido. Falha não desfaz a ativação, mas
    // volta na resposta para a tela dizer "e-mail não enviado".
    const email: ResultadoBoasVindas = await enviarBoasVindas(supabase, clientId);

    return NextResponse.json({ success: true, email, cofre: { ok: cofre.ok, erro: cofre.erro ?? null } });
  }

  // ─── Provision setup (checklist + notificação + e-mail) SEM tocar nos campos do cliente ───
  // Usado pela tela de revisão "Pendentes", que já salva os campos editados pelo admin e NÃO pode
  // ter esses valores sobrescritos pela submissão (como o approve faz). Aqui só rodam os efeitos.
  if (body.action === "provision") {
    const { clientId } = body;
    if (!clientId) return NextResponse.json({ error: "clientId obrigatório" }, { status: 400 });

    // A tela de Pendentes já tirou o draft_status: é aqui que o cliente vira cliente. Link do portal +
    // aviso no grupo de cadastro (a função confere se o rascunho saiu mesmo e manda uma vez só).
    dispararLinkDoPortal(clientId, "aprovacao");
    dispararPastaDoCliente(clientId, "aprovacao");

    const { data: clientRow } = await supabase
      .from("clients")
      .select("name, nome_fantasia, service_type, assigned_traffic, assigned_social, assigned_designer")
      .eq("id", clientId).maybeSingle();
    const clientName = clientRow?.nome_fantasia || clientRow?.name || "Cliente";
    const serviceType = clientRow?.service_type ?? "lone_growth";

    // Checklist por frente contratada — a lista mora em lib/clients/conversao.ts (a conversão do CRM usa a mesma).
    const items = itensOnboardingPara(serviceType);

    const { data: existing } = await supabase.from("onboarding_items").select("id").eq("client_id", clientId).limit(1);
    if (!existing || existing.length === 0) {
      await supabase.from("onboarding_items").insert(
        items.map((item) => ({ client_id: clientId, label: item.label, department: item.department, sort_order: item.sort_order, completed: false }))
      );
    }

    const assigned = [clientRow?.assigned_traffic, clientRow?.assigned_social, clientRow?.assigned_designer].filter(Boolean);
    if (assigned.length > 0) {
      await supabase.from("notifications").insert({
        type: "system", title: "Novo Projeto",
        body: `Voce foi escalado para a conta ${clientName}. Verifique o onboarding e inicie o setup.`,
        client_id: clientId,
      });
    }

    // A SENHA DO CADASTRO CHEGA AO COFRE DO SOCIAL (achado A, 24/10/2026). Este é o caminho da
    // tela Cadastros Pendentes — o que de fato ativa cliente — e não espelhava: o social ficava sem a
    // senha que o cliente mandou. Lê a ficha (que pode ter sido corrigida pelo time) e, onde ela não
    // tem, o último cadastro; decifra e espelha (lib/onboarding/espelho.ts).
    const { data: ultimoCadastro, error: eCad } = await supabase.from("client_onboarding_submissions")
      .select(COLUNAS_RASCUNHO_ESPELHO).eq("client_id", clientId)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (eCad) console.error("[onboarding provision] cadastro não lido para o cofre:", eCad.message);
    const cofre = await espelharCadastroNoCofre(clientId, (ultimoCadastro as unknown as Record<string, unknown> | null) ?? null);
    if (!cofre.ok) console.error("[onboarding provision] espelho do cofre falhou:", cofre.erro);

    // E-mail de boas-vindas pela função interna (item 3.9): antes um fetch sem login levava 401 calado.
    const email: ResultadoBoasVindas = await enviarBoasVindas(supabase, clientId);

    return NextResponse.json({ success: true, email, cofre: { ok: cofre.ok, erro: cofre.erro ?? null } });
  }

  // ─── Reject/delete draft (admin action) ───
  if (body.action === "reject") {
    const { clientId } = body;
    // Só rascunho (draft_status preenchido) pode ser rejeitado; cliente ativo sai por "Encerrar parceria".
    const { data: apagados, error } = await supabase.from("clients").delete()
      .eq("id", clientId).not("draft_status", "is", null).select("id");
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!apagados?.length) return NextResponse.json({ error: "Só dá pra rejeitar cadastro em rascunho." }, { status: 409 });
    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: "Invalid action" }, { status: 400 });
}
