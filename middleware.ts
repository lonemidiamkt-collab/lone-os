import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { destinoNoComercial, ehHostComercial } from "@/lib/navegacao/casco";

// Public paths that don't require authentication
// /api/cs/inbound: webhook da Evolution (sem cookie/JWT) — público no middleware, mas a rota
// valida o segredo CS_INBOUND_SECRET (fail-closed se não configurado).
// "/api/team/roster" e NÃO "/api/team": a tela de login precisa da lista de quem existe ANTES de
// alguém entrar, mas criar/editar membro segue exigindo gestão logada. startsWith casa o caminho
// exato — liberar "/api/team" abriria o cadastro da equipe pro mundo.
// "/api/trafego/vendas/portal" e NÃO "/api/trafego/vendas": as vendas que o CLIENTE registra no portal
// (link público, sem login — a rota valida o token do portal como as de /api/portal). O resto de
// /api/trafego segue exigindo sessão.
// "/api/integracoes/site/lead": o formulário do site (servidor da Vercel, sem sessão) — a rota exige a
// assinatura HMAC do site e recusa sem ela. Só esse caminho; o resto de /api/integracoes exige sessão.
// "/api/crm-externo/eventos": a API aberta de CRM (outro sistema, sem sessão) — a rota exige o token da conexão
// (comparado pelo hash) e recusa sem ele. Só esse caminho.
const PUBLIC_PATHS = ["/api/crm-externo/eventos", "/api/integracoes/site/lead", "/api/integracoes/d4sign", "/api/integracoes/finance/","/api/auth", "/api/team/roster", "/api/trafego/vendas/portal", "/api/meta", "/api/ai", "/api/system", "/api/sync", "/api/onboarding", "/api/cs", "/api/emails", "/api/broadcasts", "/api/platform-updates", "/api/holidays", "/api/portal", "/api/ficha", "/onboarding", "/portal", "/ficha", "/nova-senha", "/monitoring", "/_next", "/favicon.ico", "/logo.png", "/icon-192.png", "/icon-512.png", "/manifest.json", "/sw.js", "/public"];

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const publico = PUBLIC_PATHS.some((p) => pathname.startsWith(p));

  // comercial.lonemidia.com (out/2026): só o Comercial aparece nesse endereço (lib/navegacao/casco.ts).
  // API e arquivos públicos seguem as regras de sempre, logo abaixo.
  if (!publico && !pathname.startsWith("/api/") && ehHostComercial(request.headers.get("host"))) {
    const d = destinoNoComercial(pathname);
    if (d.tipo === "reescrever") return NextResponse.rewrite(new URL(d.para, request.url));
    // Atrás do nginx o app recebe http: o endereço de volta é montado com o Host e o protocolo de fora.
    if (d.tipo === "redirecionar") {
      const proto = request.headers.get("x-forwarded-proto") || "https";
      return NextResponse.redirect(`${proto}://${request.headers.get("host")}${d.para}`);
    }
  }

  // Allow public assets and API routes
  if (publico) {
    const res = NextResponse.next();
    // Links públicos do cliente (portal de tráfego e Ficha Viva) — não indexar
    if (pathname.startsWith("/portal") || pathname.startsWith("/ficha")) {
      res.headers.set("X-Robots-Tag", "noindex, nofollow");
    }
    return res;
  }

  // Auth gate pra /api/*: aceita 2 fontes (sincronizado com lib/supabase/auth-server.ts).
  // Validação fina (decodificação de token, isAdmin) é feita no
  // route handler via getServerUser — middleware só bloqueia request claramente
  // sem credencial alguma.
  if (pathname.startsWith("/api/")) {
    // `includes`, não `endsWith`: quando o token é grande o Supabase divide o cookie em pedaços
    // nomeados `sb-<ref>-auth-token.0`, `.1`… e nenhum deles TERMINA em "-auth-token". Com
    // `endsWith`, esse usuário levava 401 do middleware antes de a rota ser chamada — sessão
    // válida, porta fechada, e sem nada no log da rota para explicar.
    // O critério aqui tem que ser o MESMO de lib/supabase/auth-server.ts, que já usava `includes`.
    const hasCookieSession = request.cookies.getAll().some(
      (c) => c.name.startsWith("sb-") && c.name.includes("-auth-token")
    );
    const authHeader = request.headers.get("authorization") || request.headers.get("Authorization") || "";
    const hasAuthHeader = /^bearer\s+\S/i.test(authHeader);

    if (!hasCookieSession && !hasAuthHeader) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // Match all paths except static files
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
