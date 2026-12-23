// @vitest-environment node
// tests/programador-avulso-regras.test.ts — 23/12/2026. Regras puras da aba Programar: post avulso e vídeo.

import { describe, expect, it } from "vitest";
import {
  avisoDoFormatoDoVideo,
  conferirVideo,
  grupoDaOperacao,
  podeProgramar,
  podeProgramarAvulso,
  podeProgramarPapel,
  type EntradaAvulso,
} from "@/lib/conteudo/programador";
import { hashDaFoto } from "@/lib/conteudo/programador-hash";

const MB = 1024 * 1024;

describe("conferirVideo", () => {
  it("aceita MP4/MOV até 90 MB, de 3 s a 15 min", () => {
    expect(conferirVideo({ bytes: 10 * MB, formato: "mp4", duracaoSeg: 30 })).toBeNull();
    expect(conferirVideo({ bytes: 90 * MB, formato: "mov", duracaoSeg: 900 })).toBeNull();
  });
  it("recusa com o que fazer", () => {
    expect(conferirVideo({ bytes: MB, formato: null, duracaoSeg: 10 })).toMatch(/MP4/);
    expect(conferirVideo({ bytes: 91 * MB, formato: "mp4", duracaoSeg: 10 })).toMatch(/91\.0 MB; o limite é 90 MB/);
    expect(conferirVideo({ bytes: MB, formato: "mp4", duracaoSeg: null })).toMatch(/duração/);
    expect(conferirVideo({ bytes: MB, formato: "mp4", duracaoSeg: 2 })).toMatch(/pelo menos 3 s/);
    expect(conferirVideo({ bytes: MB, formato: "mp4", duracaoSeg: 901 })).toMatch(/15 min/);
  });
});

describe("avisoDoFormatoDoVideo", () => {
  it("9:16 não avisa; deitado e outros avisam; sem tela não avisa", () => {
    expect(avisoDoFormatoDoVideo(1080, 1920)).toBeNull();
    expect(avisoDoFormatoDoVideo(1920, 1080)).toMatch(/deitado/);
    expect(avisoDoFormatoDoVideo(1080, 1080)).toMatch(/9:16/);
    expect(avisoDoFormatoDoVideo(null, null)).toBeNull();
  });
});

const base: EntradaAvulso = {
  papel: "social", clienteAtivo: true, qtdImagens: 0, temVideo: true, legenda: "Chegou novidade! (21) 2000-1000",
  destinos: ["instagram", "facebook"], contas: { instagram: "ig1", facebook: "pg1" },
};

describe("podeProgramarAvulso", () => {
  it("social, tráfego e gestão programam; designer não", () => {
    for (const papel of ["social", "traffic", "admin", "manager"]) expect(podeProgramarAvulso({ ...base, papel }).ok).toBe(true);
    expect(podeProgramarAvulso({ ...base, papel: "designer" })).toEqual({ ok: false, motivo: expect.stringMatching(/tráfego/) });
  });
  it("mídia: imagens OU vídeo, pelo menos uma, carrossel até 10", () => {
    expect(podeProgramarAvulso({ ...base, qtdImagens: 2 })).toMatchObject({ ok: false, motivo: expect.stringMatching(/OU um vídeo/) });
    expect(podeProgramarAvulso({ ...base, temVideo: false })).toMatchObject({ ok: false, motivo: expect.stringMatching(/Escolha a mídia/) });
    expect(podeProgramarAvulso({ ...base, temVideo: false, qtdImagens: 11 })).toMatchObject({ ok: false, motivo: expect.stringMatching(/até 10/) });
    expect(podeProgramarAvulso({ ...base, temVideo: false, qtdImagens: 10 }).ok).toBe(true);
  });
  it("legenda obrigatória e dentro dos limites; destino com conta ligada; cliente ativo", () => {
    expect(podeProgramarAvulso({ ...base, legenda: "  " })).toMatchObject({ ok: false, motivo: expect.stringMatching(/legenda/) });
    expect(podeProgramarAvulso({ ...base, legenda: "x".repeat(2201) })).toMatchObject({ ok: false, motivo: expect.stringMatching(/2200/) });
    expect(podeProgramarAvulso({ ...base, legenda: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ") })).toMatchObject({ ok: false, motivo: expect.stringMatching(/31 hashtags/) });
    expect(podeProgramarAvulso({ ...base, contas: { instagram: "ig1", facebook: null } })).toMatchObject({ ok: false, motivo: expect.stringMatching(/Página do Facebook/) });
    expect(podeProgramarAvulso({ ...base, destinos: [] })).toMatchObject({ ok: false, motivo: expect.stringMatching(/destino/) });
    expect(podeProgramarAvulso({ ...base, clienteAtivo: false })).toMatchObject({ ok: false, motivo: expect.stringMatching(/inativo/) });
  });
});

describe("tráfego programa também pelo card (o portão já deixava entrar, a regra recusava)", () => {
  it("podeProgramarPapel e podeProgramar", () => {
    expect(podeProgramarPapel("traffic")).toBe(true);
    expect(podeProgramarPapel("designer")).toBe(false);
    const r = podeProgramar({
      papel: "traffic", etapa: "agendado", clientApprovedAt: "2026-12-20T10:00:00Z", alteracaoPendente: false, arquivado: false,
      qtdArtes: 1, legenda: "ok", destinos: ["instagram"], contas: { instagram: "ig1" },
    });
    expect(r.ok).toBe(true);
  });
});

describe("impressão digital com vídeo", () => {
  const foto = { legenda: "Oi", deliveryId: null, artes: [] };
  it("post de imagem antigo mantém a mesma impressão; vídeo trocado muda", () => {
    const semVideo = hashDaFoto({ ...foto, artes: [{ anexoId: "a1", url: "u" }] }, "instagram", "ig1");
    expect(hashDaFoto({ ...foto, artes: [{ anexoId: "a1", url: "u" }], video: null }, "instagram", "ig1")).toBe(semVideo);
    const v1 = hashDaFoto({ ...foto, video: { path: "p/1.mp4", url: "u1", duracaoSeg: 10 } }, "instagram", "ig1");
    const v2 = hashDaFoto({ ...foto, video: { path: "p/2.mp4", url: "u2", duracaoSeg: 10 } }, "instagram", "ig1");
    expect(v1).not.toBe(v2);
  });
  it("grupo da operação junta os destinos do mesmo clique", () => {
    expect(grupoDaOperacao("abc-123:instagram")).toBe("abc-123");
    expect(grupoDaOperacao("abc-123")).toBe("abc-123");
  });
});
