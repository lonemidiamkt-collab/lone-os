// @vitest-environment node
// Documento do cadastro: o formato vem dos bytes; o content-type nunca vem do navegador.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const subidos = vi.hoisted(() => [] as { path: string; tipo: string }[]);
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: `u${Math.random()}`, email: "g@x.co", isAdmin: true, papel: "admin" }) }));
// A rota cria o próprio cliente (@supabase/supabase-js).
const falso = vi.hoisted(() => {
  const c: Record<string, unknown> = {};
  for (const k of ["select", "eq", "update", "order", "limit", "insert", "is", "in"]) c[k] = () => c;
  c.maybeSingle = async () => ({ data: null, error: null }); c.single = c.maybeSingle;
  c.then = (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
  const supabaseAdmin = { from: () => c, storage: { from: () => ({
    upload: async (path: string, _b: unknown, o: { contentType: string }) => { subidos.push({ path, tipo: o.contentType }); return { error: null }; },
    getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x/${p}` } }),
  }) } };
  return supabaseAdmin;
});
vi.mock("@supabase/supabase-js", () => ({ createClient: () => falso }));
vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: falso }));
const { POST } = await import("@/app/api/onboarding/upload/route");
const HEIC = [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const MP4 = [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0];
const enviar = async (nome: string, tipo: string, bytes: number[]) => {
  const fd = new FormData();
  fd.append("file", new File([new Uint8Array(bytes)], nome, { type: tipo }));
  fd.append("clientId", "11111111-1111-4111-8111-111111111111");
  fd.append("docType", "identidade");
  const r = await POST(new NextRequest("http://x", { method: "POST", body: fd })); return r.status;
};
beforeEach(() => { subidos.length = 0; });

describe("formato do documento", () => {
  it.each([["foto.heif", "image/heic"], ["foto.heic", "image/heif"], ["foto.hif", ""], ["foto.jpg", "image/jpeg"]])("HEIC como %s (%s) entra e é guardado como HEIC", async (nome, tipo) => {
    expect(await enviar(nome, tipo, HEIC)).toBeLessThan(400);
    expect(subidos[0].tipo).toBe("image/heic");
    expect(subidos[0].path).toMatch(/\.heic$/);
  });
  it("JPEG sem tipo entra; vídeo com nome de HEIC não entra", async () => {
    expect(await enviar("a.jpg", "", JPEG)).toBeLessThan(400);
    expect(await enviar("a.heic", "image/heic", MP4)).toBe(400);
  });
  it("HTML com nome de PDF continua recusado", async () => {
    expect(await enviar("x.pdf", "text/html", [..."<html><script>1</script>"].map((x) => x.charCodeAt(0)))).toBe(400);
    expect(subidos).toEqual([]);
  });
});
