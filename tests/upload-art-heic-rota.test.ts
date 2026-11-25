// /api/upload-art: quem manda são os bytes (Onda 1.1). HEIC cru leva 415 com frase que diz o que fazer —
// nunca "vídeo", nunca "Tipo não suportado ()".
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ uploads: [] as { path: string; contentType: string }[], linhas: [] as Record<string, unknown>[] }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: "u", email: "a@b.co", isAdmin: false, papel: "designer" }) }));
vi.mock("@/lib/supabase/server", () => {
  const tabela = (nome: string) => {
    const q: Record<string, unknown> = {};
    for (const k of ["select", "eq", "order", "limit"]) q[k] = () => q;
    q.maybeSingle = async () => ({ data: nome === "content_cards" ? { id: "c", image_url: null } : null, error: null });
    q.insert = (l: Record<string, unknown>) => { m.linhas.push(l); return { select: () => ({ single: async () => ({ data: { id: `a${m.linhas.length}`, ...l }, error: null }) }) }; };
    q.then = (ok: (v: unknown) => unknown) => ok({ count: 0, data: null, error: null });
    return q;
  };
  return { supabaseAdmin: {
    from: tabela, rpc: async () => ({ error: null }),
    storage: { from: () => ({
      upload: async (path: string, _b: unknown, o: { contentType: string }) => { m.uploads.push({ path, contentType: o.contentType }); return { error: null }; },
      getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x/${p}` } }), remove: async () => ({}),
    }) },
  } };
});

const { POST } = await import("@/app/api/upload-art/route");
const CARD = "11111111-1111-4111-8111-111111111111";
const HEIC = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0, 0x6d, 0x69, 0x66, 0x31, 0x68, 0x65, 0x69, 0x63]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const manda = async (cardId: string, bytes: Uint8Array, nome: string, type: string) => {
  const file = new File([bytes as BlobPart], nome, { type });
  if (!file.arrayBuffer) Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
  const fd = new Map<string, unknown>([["cardId", cardId], ["tipo", "entrega"]]);
  const req = { headers: new Headers(), formData: async () => ({ get: (k: string) => fd.get(k) ?? null, getAll: () => [file] }) } as unknown as NextRequest;
  const r = await POST(req);
  return { status: r.status, corpo: await r.json() };
};

beforeEach(() => { m.uploads.length = 0; m.linhas.length = 0; });

describe("upload de arte pelos bytes", () => {
  it.each([["card", CARD], ["avulso", "misc"]])("%s: HEIC cru → 415 com frase, nada gravado", async (_n, alvo) => {
    for (const tipo of ["", "image/heic", "image/jpeg", "video/mp4"]) {
      const r = await manda(alvo, HEIC, "IMG_1.HEIC", tipo);
      expect(r.status).toBe(415);
      expect(r.corpo.error).toMatch(/HEIC/);
      expect(r.corpo.error).toMatch(/atualize a página/);
    }
    expect(m.uploads).toEqual([]);
  });
  it("PNG com tipo vazio (Windows) sobe como image/png", async () => {
    const r = await manda(CARD, PNG, "arte.png", "");
    expect(r.status).toBe(200);
    expect(m.uploads[0].contentType).toBe("image/png");
    expect(m.uploads[0].path).toMatch(/\.png$/);
    expect(m.linhas[0]).toMatchObject({ card_id: CARD, tipo: "entrega" });
    expect((await manda("misc", PNG, "arte.png", "")).corpo.type).toBe("image/png");
  });
  it("lixo com tipo de imagem continua recusado, sem '()' na frase", async () => {
    const r = await manda(CARD, new Uint8Array(40), "x.png", "");
    expect(r.status).toBe(415);
    expect(r.corpo.error).not.toMatch(/\(\)/);
  });
});
