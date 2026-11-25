"use client";

// components/conteudo/useEdicaoDoCard.ts — os campos de texto do card aberto (Onda 2, 2.1).
// Guarda o que a pessoa escreveu e o que ela TINHA VISTO (a base): só o que mudou vai ao servidor, e
// o que outra pessoa mudou no meio vira escolha, nunca sobrescrita calada (lib/conteudo/edicao-card.ts).

import { useCallback, useEffect, useRef, useState } from "react";
import { useContentStore } from "@/stores/useContentStore";
import { htmlToMarkdown } from "@/components/Markdown";
import {
  acompanharServidor, camposMudados, CAMPOS_DA_EDICAO, ConflitoDeEdicao, corpoDoSalvar, textoDaEscolha, valoresDoCard,
  type CampoDaEdicao, type CampoEmConflito, type Escolha, type ValoresDoCard,
} from "@/lib/conteudo/edicao-card";
import type { ContentCard } from "@/lib/types";

/** Briefing antigo está em HTML; a tela trabalha em Markdown. */
const naTela = (bruto: ValoresDoCard): ValoresDoCard => ({ ...bruto, briefing: htmlToMarkdown(bruto.briefing) });

interface Estado {
  valores: ValoresDoCard;
  /** O que a pessoa viu, como a tela mostra (para saber o que mudou). */
  base: ValoresDoCard;
  /** O que a pessoa viu, como está gravado (é o que o servidor compara). */
  bruto: ValoresDoCard;
  /** Outra pessoa mudou um campo que está sendo editado aqui. */
  mudouPorFora: CampoDaEdicao[];
}

const inicial = (card: ContentCard): Estado => {
  const bruto = valoresDoCard(card);
  return { valores: naTela(bruto), base: naTela(bruto), bruto, mudouPorFora: [] };
};

export type ResultadoDoSalvar = "salvo" | "nada" | "conflito" | "erro";

export function useEdicaoDoCard(card: ContentCard) {
  const updateContentCard = useContentStore((s) => s.updateContentCard);
  const [estado, setEstado] = useState<Estado>(() => inicial(card));
  const atual = useRef(estado);
  const [salvando, setSalvando] = useState(false);
  const emVoo = useRef(false);
  const [conflitos, setConflitos] = useState<CampoEmConflito[] | null>(null);

  const trocar = useCallback((novo: Estado) => { atual.current = novo; setEstado(novo); }, []);

  const set = useCallback((campo: CampoDaEdicao, valor: string) => {
    trocar({ ...atual.current, valores: { ...atual.current.valores, [campo]: valor } });
  }, [trocar]);

  // O card vivo mudou (outra pessoa, o cliente, o próprio salvar): o que não está sendo editado acompanha.
  const { title, dueDate, briefing, caption, hashtags, observations } = card;
  useEffect(() => {
    const e = atual.current;
    const bruto = valoresDoCard({ title, dueDate, briefing, caption, hashtags, observations });
    const r = acompanharServidor(e.valores, e.base, naTela(bruto));
    const novoBruto = { ...e.bruto };
    for (const c of CAMPOS_DA_EDICAO) if (!r.mudouPorFora.includes(c)) novoBruto[c] = bruto[c];
    trocar({ valores: r.atual, base: r.base, bruto: novoBruto, mudouPorFora: r.mudouPorFora });
  }, [title, dueDate, briefing, caption, hashtags, observations, trocar]);

  /** Salva os campos mudados (ou só os pedidos). O texto só sai da tela como "salvo" depois do sim. */
  const salvar = useCallback(async (so?: readonly CampoDaEdicao[]): Promise<ResultadoDoSalvar> => {
    if (emVoo.current) return "nada";
    const e = atual.current;
    const tudo = corpoDoSalvar(e.valores, e.base);
    const campos = (Object.keys(tudo.updates) as CampoDaEdicao[]).filter((c) => !so || so.includes(c));
    if (!campos.length) return "nada";
    const updates = Object.fromEntries(campos.map((c) => [c, tudo.updates[c]])) as unknown as Partial<ContentCard>;
    const base = Object.fromEntries(campos.map((c) => [c, e.bruto[c].trim() ? e.bruto[c] : null]));
    const enviados = Object.fromEntries(campos.map((c) => [c, e.valores[c]])) as Partial<ValoresDoCard>;
    emVoo.current = true; setSalvando(true);
    try {
      await updateContentCard(card.id, updates, { base });
      // O que foi enviado vira a base. Quem continuou digitando durante o envio segue com edição pendente.
      const agora = atual.current;
      const gravado = Object.fromEntries(campos.map((c) => [c, tudo.updates[c] ?? ""])) as Partial<ValoresDoCard>;
      const valores = { ...agora.valores };
      // Título sai sem espaço nas pontas: a tela acompanha o que foi gravado, se ninguém mexeu nele.
      for (const c of campos) if (valores[c] === enviados[c]) valores[c] = gravado[c] ?? "";
      trocar({
        valores, base: { ...agora.base, ...gravado }, bruto: { ...agora.bruto, ...gravado },
        mudouPorFora: agora.mudouPorFora.filter((c) => !campos.includes(c)),
      });
      return "salvo";
    } catch (err) {
      if (err instanceof ConflitoDeEdicao) { setConflitos(err.conflitos); return "conflito"; }
      return "erro"; // o store já avisou
    } finally {
      emVoo.current = false; setSalvando(false);
    }
  }, [card.id, updateContentCard, trocar]);

  /** A pessoa escolheu qual versão fica em cada campo: aplica e salva de novo (conferindo outra vez). */
  const resolver = useCallback(async (escolhas: Partial<Record<CampoDaEdicao, Escolha>>): Promise<ResultadoDoSalvar> => {
    const e = atual.current;
    const valores = { ...e.valores }, base = { ...e.base }, bruto = { ...e.bruto };
    const resolvidos: CampoDaEdicao[] = [];
    for (const c of conflitos ?? []) {
      const escolha = escolhas[c.campo];
      if (!escolha) continue;
      // O servidor manda o que está GRAVADO; a tela trabalha em Markdown. "Minha" não passa pela conversão.
      const doCard = c.campo === "briefing" ? htmlToMarkdown(c.atual) : c.atual;
      valores[c.campo] = textoDaEscolha({ ...c, atual: doCard, seu: e.valores[c.campo] }, escolha);
      base[c.campo] = doCard;
      bruto[c.campo] = c.atual;
      resolvidos.push(c.campo);
    }
    trocar({ valores, base, bruto, mudouPorFora: e.mudouPorFora.filter((c) => !resolvidos.includes(c)) });
    setConflitos(null);
    const r = await salvar();
    return r === "nada" ? "salvo" : r;
  }, [conflitos, salvar, trocar]);

  /** Volta o campo ao que está no card (Cancelar). */
  const desfazer = useCallback((campo: CampoDaEdicao) => {
    const bruto = valoresDoCard({ title, dueDate, briefing, caption, hashtags, observations });
    const e = atual.current;
    trocar({
      valores: { ...e.valores, [campo]: naTela(bruto)[campo] }, base: { ...e.base, [campo]: naTela(bruto)[campo] },
      bruto: { ...e.bruto, [campo]: bruto[campo] }, mudouPorFora: e.mudouPorFora.filter((c) => c !== campo),
    });
  }, [title, dueDate, briefing, caption, hashtags, observations, trocar]);

  return {
    valores: estado.valores, set, salvar, salvando, desfazer,
    mudados: camposMudados(estado.valores, estado.base),
    mudouPorFora: estado.mudouPorFora,
    conflitos, resolver, voltarAEditar: useCallback(() => setConflitos(null), []),
  };
}
