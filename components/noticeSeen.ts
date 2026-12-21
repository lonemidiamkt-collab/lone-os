"use client";

// Avisos da empresa (notices): controle de "já visto" por usuário, no navegador.
// Regra única usada pelo sino (contador), pela lista "Avisos da Empresa" e pelo
// popup de aviso urgente — um aviso visto em qualquer um deles não volta a chamar atenção.

import { useEffect, useState } from "react";

const KEY = "lone-os-notices-seen";
const EVENT = "lone-os:notices-seen";
const MAX_IDS = 400;

export function getSeenNotices(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function markNoticesSeen(ids: string[]) {
  if (typeof window === "undefined" || ids.length === 0) return;
  const seen = getSeenNotices();
  let changed = false;
  for (const id of ids) {
    if (!seen.has(id)) { seen.add(id); changed = true; }
  }
  if (!changed) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(Array.from(seen).slice(-MAX_IDS)));
  } catch { /* storage cheio/bloqueado: ignora */ }
  window.dispatchEvent(new Event(EVENT));
}

/** Conjunto de ids de avisos já vistos, atualizado quando qualquer parte da tela marca algum. */
export function useSeenNotices(): Set<string> {
  const [seen, setSeen] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const sync = () => setSeen(getSeenNotices());
    sync();
    const onStorage = (e: StorageEvent) => { if (e.key === KEY) sync(); };
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return seen;
}
