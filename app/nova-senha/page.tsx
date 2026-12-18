"use client";

// /nova-senha?t=<código> — a pessoa da equipe escolhe a própria senha pelo link de uso único que um admin
// mandou (app/api/auth/link-nova-senha). Pública: quem chega aqui está justamente sem conseguir entrar.
// 18/12/2026, lib/auth/nova-senha.ts.

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { codigoValido, problemaDaSenha, SENHA_MINIMA } from "@/lib/auth/nova-senha";

function Formulario() {
  const t = useSearchParams().get("t") ?? "";
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [ver, setVer] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [pronto, setPronto] = useState(false);

  if (!codigoValido(t)) {
    return <p className="text-sm text-red-600">Este link está incompleto. Abra de novo o link que você recebeu ou peça um novo a um administrador.</p>;
  }
  if (pronto) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-gray-700">Senha nova gravada. Entre com o seu e-mail e a senha que você acabou de escolher.</p>
        <a href="/" className="block w-full rounded-lg bg-[#0d4af5] px-4 py-3 text-center text-sm font-semibold text-white">Entrar no Lone OS</a>
      </div>
    );
  }

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    const problema = problemaDaSenha(senha, confirmacao);
    if (problema) { setErro(problema); return; }
    setEnviando(true); setErro(null);
    try {
      const r = await fetch("/api/auth/nova-senha", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ t, senha }) });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!r.ok || !j.ok) { setErro(j.error ?? "Não consegui gravar a senha. Tente de novo."); return; }
      setPronto(true);
    } catch {
      setErro("Sem conexão agora. Confira a internet e tente de novo — o link continua valendo.");
    } finally {
      setEnviando(false);
    }
  }

  const tipo = ver ? "text" : "password";
  return (
    <form onSubmit={enviar} className="space-y-4">
      <label className="block text-sm font-medium text-gray-700">
        Nova senha
        <input type={tipo} value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" autoFocus
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-3 text-base" />
      </label>
      <label className="block text-sm font-medium text-gray-700">
        Repita a senha
        <input type={tipo} value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} autoComplete="new-password"
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-3 text-base" />
      </label>
      <label className="flex items-center gap-2 text-sm text-gray-600">
        <input type="checkbox" checked={ver} onChange={(e) => setVer(e.target.checked)} /> Mostrar a senha
      </label>
      <p className="text-xs text-gray-500">Pelo menos {SENHA_MINIMA} caracteres.</p>
      {erro && <p role="alert" className="text-sm text-red-600">{erro}</p>}
      <button type="submit" disabled={enviando}
        className="w-full rounded-lg bg-[#0d4af5] px-4 py-3 text-sm font-semibold text-white disabled:opacity-60">
        {enviando ? "Gravando…" : "Gravar senha nova"}
      </button>
    </form>
  );
}

export default function NovaSenhaPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-sm">
        <h1 className="mb-1 text-lg font-semibold text-gray-900">Escolha sua senha nova</h1>
        <p className="mb-5 text-sm text-gray-500">Lone OS · este link vale uma vez só.</p>
        <Suspense fallback={null}><Formulario /></Suspense>
      </div>
    </main>
  );
}
