// @vitest-environment node
// tests/meta-publicar-ig.test.ts — 22/12/2026.
//
// O publicador do Instagram em etapas. Antes, um preparo com ERROR seguia para publicar e uma resposta que não
// chegava virava erro (e quem tentasse de novo publicava em dobro). Aqui uma Meta de mentira responde.

import { describe, expect, it } from "vitest";
import {
  cotaIg,
  criarContainer,
  procurarPostRecente,
  publicarContainer,
  statusContainer,
  type Buscar,
} from "@/lib/meta/publicar-ig";

type Rota = (url: URL, corpo: URLSearchParams) => { status?: number; json?: unknown } | "cai";

function metaFalsa(rota: Rota) {
  const chamadas: { metodo: string; caminho: string; corpo: URLSearchParams }[] = [];
  const buscar: Buscar = async (entrada, init) => {
    const url = new URL(String(entrada));
    const corpo = init?.body ? new URLSearchParams(String(init.body)) : url.searchParams;
    chamadas.push({ metodo: init?.method ?? "GET", caminho: url.pathname.replace(/^\/v[\d.]+\//, ""), corpo });
    const r = rota(url, corpo);
    if (r === "cai") throw new Error("socket hang up");
    return new Response(r.json === undefined ? "lixo" : JSON.stringify(r.json), { status: r.status ?? 200 });
  };
  return { buscar, chamadas };
}

describe("preparo da mídia", () => {
  it("uma arte vira um container com a legenda", async () => {
    const m = metaFalsa(() => ({ json: { id: "c1" } }));
    const r = await criarContainer("ig1", [{ url: "https://x/1.jpg" }], "Oi", "tk", m.buscar);
    expect(r).toEqual({ ok: true, containerId: "c1" });
    expect(m.chamadas[0].caminho).toBe("ig1/media");
    expect(m.chamadas[0].corpo.get("caption")).toBe("Oi");
    expect(m.chamadas[0].corpo.get("access_token")).toBe("tk");
  });

  it("carrossel: um container por imagem e um que amarra, na ordem", async () => {
    let n = 0;
    const m = metaFalsa(() => ({ json: { id: `c${++n}` } }));
    const r = await criarContainer("ig1", [{ url: "https://x/1.jpg" }, { url: "https://x/2.jpg" }], "Oi", "tk", m.buscar);
    expect(r).toEqual({ ok: true, containerId: "c3" });
    expect(m.chamadas[0].corpo.get("is_carousel_item")).toBe("true");
    expect(m.chamadas[0].corpo.get("caption")).toBeNull();
    expect(m.chamadas[2].corpo.get("children")).toBe("c1,c2");
    expect(m.chamadas[2].corpo.get("media_type")).toBe("CAROUSEL");
  });

  it("recusa da Meta diz qual imagem e de que tipo é o erro", async () => {
    let n = 0;
    const m = metaFalsa(() =>
      ++n === 2 ? { status: 400, json: { error: { message: "Invalid aspect ratio", code: 36003 } } } : { json: { id: "c1" } },
    );
    const r = await criarContainer("ig1", [{ url: "a" }, { url: "b" }], "Oi", "tk", m.buscar);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.erro.mensagem).toMatch(/imagem 2 do carrossel/);
      expect(r.erro.tipo).toBe("permanente");
    }
  });

  it("mais de 10 artes nem chama a Meta", async () => {
    const m = metaFalsa(() => ({ json: { id: "x" } }));
    const r = await criarContainer("ig1", Array.from({ length: 11 }, () => ({ url: "a" })), "Oi", "tk", m.buscar);
    expect(r.ok).toBe(false);
    expect(m.chamadas).toHaveLength(0);
  });

  it("estado do preparo: ERROR é lido como ERROR, nunca como pronto", async () => {
    const m = metaFalsa(() => ({ json: { status_code: "ERROR", status: "Error: media download failed" } }));
    expect(await statusContainer("c1", "tk", m.buscar)).toEqual({ ok: true, status: "ERROR", detalhe: "Error: media download failed" });
  });
});

describe("publicar", () => {
  it("devolve o id do post", async () => {
    const m = metaFalsa(() => ({ json: { id: "p1" } }));
    expect(await publicarContainer("ig1", "c1", "tk", m.buscar)).toEqual({ ok: true, postId: "p1" });
    expect(m.chamadas[0].caminho).toBe("ig1/media_publish");
    expect(m.chamadas[0].corpo.get("creation_id")).toBe("c1");
  });

  it("conexão que cai é dúvida, não erro definitivo", async () => {
    const m = metaFalsa(() => "cai");
    const r = await publicarContainer("ig1", "c1", "tk", m.buscar);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.erro.semResposta).toBe(true);
      expect(r.erro.tipo).toBe("temporario");
    }
  });

  it("resposta 200 sem id também é dúvida", async () => {
    const m = metaFalsa(() => ({ json: {} }));
    const r = await publicarContainer("ig1", "c1", "tk", m.buscar);
    expect(!r.ok && r.erro.semResposta).toBe(true);
  });

  it("token caído é classificado como token", async () => {
    const m = metaFalsa(() => ({ status: 400, json: { error: { message: "Session expired", code: 190, error_subcode: 463 } } }));
    const r = await publicarContainer("ig1", "c1", "tk", m.buscar);
    expect(!r.ok && r.erro.tipo).toBe("token");
  });

  it("limite de posts da conta é cota", async () => {
    const m = metaFalsa(() => ({ status: 400, json: { error: { message: "limit", code: 9, error_subcode: 2207042 } } }));
    const r = await publicarContainer("ig1", "c1", "tk", m.buscar);
    expect(!r.ok && r.erro.tipo).toBe("cota");
  });
});

describe("tirar a dúvida", () => {
  const agora = "2026-12-23T14:30:00.000Z";

  it("acha o post pela legenda publicada a partir da hora", async () => {
    const m = metaFalsa(() => ({
      json: {
        data: [
          { id: "velho", caption: "Feliz Natal", timestamp: "2026-12-20T10:00:00+0000" },
          { id: "p9", caption: "Feliz  Natal\n", timestamp: "2026-12-23T14:30:20+0000", permalink: "https://instagram.com/p/x" },
        ],
      },
    }));
    expect(await procurarPostRecente("ig1", "Feliz Natal", agora, "tk", m.buscar)).toEqual({
      ok: true,
      achado: { postId: "p9", permalink: "https://instagram.com/p/x" },
    });
  });

  it("post antigo com a mesma legenda não conta", async () => {
    const m = metaFalsa(() => ({ json: { data: [{ id: "velho", caption: "Feliz Natal", timestamp: "2026-12-20T10:00:00+0000" }] } }));
    expect(await procurarPostRecente("ig1", "Feliz Natal", agora, "tk", m.buscar)).toEqual({ ok: true, achado: null });
  });

  it("se a leitura falha, diz que falhou (não diz que não achou)", async () => {
    const m = metaFalsa(() => "cai");
    const r = await procurarPostRecente("ig1", "Feliz Natal", agora, "tk", m.buscar);
    expect(r.ok).toBe(false);
  });
});

describe("cota", () => {
  it("lê usado e total", async () => {
    const m = metaFalsa(() => ({ json: { data: [{ quota_usage: 3, config: { quota_total: 100, quota_duration: 86400 } }] } }));
    expect(await cotaIg("ig1", "tk", m.buscar)).toEqual({ ok: true, usado: 3, total: 100 });
  });

  it("resposta sem números é falha, não zero", async () => {
    const m = metaFalsa(() => ({ json: { data: [] } }));
    expect((await cotaIg("ig1", "tk", m.buscar)).ok).toBe(false);
  });
});
