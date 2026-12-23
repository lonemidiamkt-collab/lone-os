// tests/limpar-videos.test.ts — 23/12/2026. Vídeo de post que saiu há uma semana sai do bucket; o que ainda vai sair fica.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ velhas: [] as unknown[], vivas: [] as unknown[], remove: vi.fn() }));
vi.mock("@/lib/supabase/server", () => {
  const consulta = (dados: () => unknown[]) => {
    const q: Record<string, unknown> = {};
    for (const k of ["select", "in", "lt", "gte", "not", "limit"]) q[k] = () => q;
    q.then = (r: (v: unknown) => unknown) => r({ data: dados(), error: null });
    return q;
  };
  let n = 0;
  return {
    supabaseAdmin: {
      from: () => consulta(() => (n++ % 2 === 0 ? m.velhas : m.vivas)),
      storage: { from: () => ({ remove: m.remove }) },
    },
  };
});

const { limparVideosAntigos } = await import("@/lib/conteudo/programador-avulso-server");
const { horaDaLimpeza } = await import("@/lib/conteudo/programador-vigia");

const video = (path: string) => ({ foto: { video: { path } } });

beforeEach(() => { m.remove.mockReset().mockResolvedValue({ error: null }); });

describe("limparVideosAntigos", () => {
  it("apaga o vídeo antigo e poupa o que uma publicação viva ainda usa", async () => {
    m.velhas = [video("publicacoes/avulso/c1/a.mp4"), video("publicacoes/avulso/c1/b.mp4"), { foto: { artes: [] } }];
    m.vivas = [video("publicacoes/avulso/c1/b.mp4")];
    const r = await limparVideosAntigos({ agora: Date.parse("2026-12-30T07:00:00Z") });
    expect(r).toEqual({ ok: true, apagados: 1 });
    expect(m.remove).toHaveBeenCalledWith(["publicacoes/avulso/c1/a.mp4"]);
  });

  it("ensaio só conta; falha do bucket aparece como falha", async () => {
    m.velhas = [video("publicacoes/avulso/c1/a.mp4")];
    m.vivas = [];
    expect(await limparVideosAntigos({ ensaio: true })).toEqual({ ok: true, apagados: 1 });
    expect(m.remove).not.toHaveBeenCalled();
    m.remove.mockResolvedValue({ error: { message: "sem permissão" } });
    const r = await limparVideosAntigos();
    expect(r.ok).toBe(false);
    expect(r.erro).toMatch(/sem permissão/);
  });

  it("nunca apaga fora da pasta do post avulso", async () => {
    m.velhas = [video("cards/c1/arte.mp4")];
    m.vivas = [];
    expect(await limparVideosAntigos()).toEqual({ ok: true, apagados: 0 });
    expect(m.remove).not.toHaveBeenCalled();
  });

  it("roda só na rodada das 4h de Brasília", () => {
    expect(horaDaLimpeza(Date.parse("2026-12-23T07:02:00Z"))).toBe(true);
    expect(horaDaLimpeza(Date.parse("2026-12-23T07:05:00Z"))).toBe(false);
    expect(horaDaLimpeza(Date.parse("2026-12-23T04:00:00Z"))).toBe(false);
  });
});
