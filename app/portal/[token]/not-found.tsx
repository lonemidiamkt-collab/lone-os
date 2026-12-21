import { Lock } from "lucide-react";

export default function PortalNotFound() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-6 text-center bg-background text-foreground">
      <div className="mb-6 w-14 h-14 rounded-2xl bg-card border border-border flex items-center justify-center text-muted-foreground">
        <Lock size={24} strokeWidth={1.6} aria-hidden />
      </div>
      <h1 className="text-xl font-semibold mb-2">Link expirado ou inválido</h1>
      <p className="text-muted-foreground text-sm max-w-xs leading-relaxed">
        Entre em contato com seu gestor da Lone Mídia para receber um novo link de acesso.
      </p>
      <a
        href="https://wa.me/5522981530700"
        target="_blank"
        rel="noopener noreferrer"
        className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold text-white"
        style={{ background: "#25D366" }}
      >
        Falar com a equipe
      </a>
    </div>
  );
}
