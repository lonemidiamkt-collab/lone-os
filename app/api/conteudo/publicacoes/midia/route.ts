// app/api/conteudo/publicacoes/midia/route.ts — envia a mídia do post avulso (23/12/2026).
//
// POST multipart { clientId, file } → confere pelos bytes e guarda na pasta do cliente (bucket arts):
//   imagem PNG/JPEG/WebP até 10 MB → vira o JPEG do feed; vídeo MP4/MOV até 90 MB (maior que isso o navegador comprime antes), de 3 s a 15 min.
// Devolve { midia } com caminho, endereço, tamanho da tela (e duração do vídeo). Nada é programado aqui.
//
// O arquivo passa pelo servidor (e não direto ao Storage por URL assinada) porque o nginx da VPS não encaminha
// /supabase/storage/v1/object/upload/sign; bucket e storage em 100 MB, nginx 100M, Cloudflare corta em 100 MB por pedido (23/12).

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextRequest, NextResponse } from "next/server";
import { LIMITE_VIDEO_MB } from "@/lib/conteudo/programador";
import { portaoDoProgramador } from "@/lib/conteudo/programador-portao";
import { guardarMidia } from "@/lib/conteudo/programador-avulso-server";

const TETO_CORPO = (LIMITE_VIDEO_MB + 1) * 1024 * 1024;

export async function POST(req: NextRequest) {
  const g = await portaoDoProgramador(req);
  if (g instanceof NextResponse) return g;
  const tamanho = Number(req.headers.get("content-length") ?? "0");
  if (tamanho > TETO_CORPO) {
    return NextResponse.json({ error: `Arquivo grande demais: o limite é ${LIMITE_VIDEO_MB} MB para vídeo e 10 MB para imagem.` }, { status: 413 });
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Não consegui ler o arquivo enviado. Tente de novo." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Arquivo ausente." }, { status: 400 });
  const r = await guardarMidia({ clientId: String(form.get("clientId") ?? ""), nome: file.name || "arquivo", bytes: Buffer.from(await file.arrayBuffer()) });
  return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.erro }, { status: r.status });
}
