// @vitest-environment node
// tests/programador-regras.test.ts — 22/12/2026.
//
// Regras puras do Programador: o Lone OS passa a publicar no Facebook e no Instagram porque o que é programado
// no Business Suite não aparece na API. Aqui ficam travadas as regras que impedem post em dobro, post com arte
// velha, hora errada e erro calado.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  classificarErroMeta,
  conferirHorario,
  decidirAtraso,
  ESTADOS,
  ESTADOS_QUE_TRAVAM,
  horaSaoPauloParaISO,
  isoParaSaoPaulo,
  podeMexerPelaTela,
  podeProgramar,
  podeTransitar,
  proximaTentativa,
  sugestaoDoCard,
  type EntradaProgramar,
} from "@/lib/conteudo/programador";
import { hashDaFoto } from "@/lib/conteudo/programador-hash";

const AGORA = Date.parse("2026-12-22T15:00:00.000Z"); // 12:00 em São Paulo

describe("hora de São Paulo", () => {
  it("vira ISO com −03:00 fixo", () => {
    expect(horaSaoPauloParaISO("2026-12-23", "11:30")).toBe("2026-12-23T14:30:00.000Z");
    expect(horaSaoPauloParaISO("2026-12-31", "23:15")).toBe("2027-01-01T02:15:00.000Z");
  });

  it("recusa data que não existe e hora fora do formato", () => {
    expect(horaSaoPauloParaISO("2027-02-31", "10:00")).toBeNull();
    expect(horaSaoPauloParaISO("2026-12-23", "25:00")).toBeNull();
    expect(horaSaoPauloParaISO("2026-12-23", "9:00")).toBeNull();
    expect(horaSaoPauloParaISO("23/12/2026", "10:00")).toBeNull();
  });

  it("volta para data e hora de São Paulo", () => {
    expect(isoParaSaoPaulo("2027-01-01T02:15:00.000Z")).toEqual({ data: "2026-12-31", hora: "23:15" });
  });

  it("a sugestão vem da data de postagem do card, e sem hora não inventa", () => {
    expect(sugestaoDoCard({ dueDate: "2026-12-23", dueTime: "18:00:00" })).toBe("2026-12-23T21:00:00.000Z");
    expect(sugestaoDoCard({ dueDate: "2026-12-23", dueTime: null })).toBeNull();
    expect(sugestaoDoCard({ dueDate: null, dueTime: "18:00" })).toBeNull();
  });
});

describe("horário escolhido", () => {
  it("precisa de 15 minutos de antecedência", () => {
    expect(conferirHorario(new Date(AGORA + 10 * 60_000).toISOString(), AGORA)).toBe("cedo_demais");
    expect(conferirHorario(new Date(AGORA + 16 * 60_000).toISOString(), AGORA)).toBeNull();
  });

  it("barra ano trocado e lixo", () => {
    expect(conferirHorario("2027-12-23T14:00:00Z", AGORA)).toBe("longe_demais");
    expect(conferirHorario("amanhã", AGORA)).toBe("invalido");
  });

  it("atraso pequeno sai, atraso grande espera alguém", () => {
    const iso = (min: number) => new Date(AGORA - min * 60_000).toISOString();
    expect(decidirAtraso(iso(1), AGORA)).toBe("no_horario");
    expect(decidirAtraso(iso(20), AGORA)).toBe("atrasado_sai");
    expect(decidirAtraso(iso(31), AGORA)).toBe("segurar");
  });

  it("tenta de novo em 2, 5 e 15 minutos e depois para", () => {
    expect(proximaTentativa(1, AGORA)).toBe(new Date(AGORA + 2 * 60_000).toISOString());
    expect(proximaTentativa(2, AGORA)).toBe(new Date(AGORA + 5 * 60_000).toISOString());
    expect(proximaTentativa(3, AGORA)).toBe(new Date(AGORA + 15 * 60_000).toISOString());
    expect(proximaTentativa(4, AGORA)).toBeNull();
  });
});

describe("estados", () => {
  it("no ar e cancelado são finais", () => {
    for (const e of ESTADOS) {
      expect(podeTransitar("no_ar", e)).toBe(false);
      expect(podeTransitar("cancelado", e)).toBe(false);
    }
  });

  it("sugerido só sai com confirmação: nunca vai direto para publicar", () => {
    expect(podeTransitar("sugerido", "publicando")).toBe(false);
    expect(podeTransitar("sugerido", "preparando")).toBe(false);
    expect(podeTransitar("sugerido", "programado")).toBe(true);
  });

  it("dúvida não volta a publicar sem passar pela conferência", () => {
    expect(podeTransitar("publicando", "publicando")).toBe(false);
    expect(podeTransitar("duvida", "no_ar")).toBe(true);
  });

  it("depois de enviado à Meta a tela não cancela nem reprograma", () => {
    expect(podeMexerPelaTela("publicando")).toBe(false);
    expect(podeMexerPelaTela("duvida")).toBe(false);
    expect(podeMexerPelaTela("no_ar")).toBe(false);
    expect(podeMexerPelaTela("programado")).toBe(true);
  });

  it("só cancelado libera a trava contra post em dobro", () => {
    expect(ESTADOS_QUE_TRAVAM).not.toContain("cancelado");
    expect(ESTADOS_QUE_TRAVAM).toContain("no_ar");
    expect(ESTADOS_QUE_TRAVAM).toContain("falhou");
  });

  it("a migration conhece os mesmos estados e trava card × destino × conta", () => {
    const sql = readFileSync("supabase/migrations/20261222200000_programador.sql", "utf8");
    for (const e of ESTADOS) expect(sql).toContain(`'${e}'`);
    expect(sql).toMatch(/publicacoes_uma_viva\s+ON public\.publicacoes \(card_id, destino, conta_id\) WHERE estado <> 'cancelado'/);
    expect(sql).toMatch(/FOR UPDATE SKIP LOCKED/);
    expect(sql).toMatch(/REVOKE ALL ON public\.publicacoes/);
  });
});

describe("foto do post", () => {
  const foto = {
    legenda: "Promoção de Natal",
    deliveryId: "d1",
    artes: [
      { anexoId: "a1", url: "https://x/1.jpg" },
      { anexoId: "a2", url: "https://x/2.jpg" },
    ],
  };
  const h = hashDaFoto(foto, "instagram", "ig1");

  it("é a mesma para o mesmo post, mesmo com outra URL de cópia", () => {
    const outraUrl = { ...foto, artes: foto.artes.map((a) => ({ ...a, url: a.url + "?v=2" })) };
    expect(hashDaFoto(outraUrl, "instagram", "ig1")).toBe(h);
    expect(hashDaFoto({ ...foto, legenda: "  Promoção de Natal \n" }, "instagram", "ig1")).toBe(h);
  });

  it("muda com legenda, versão da arte, ordem do carrossel, destino e conta", () => {
    expect(hashDaFoto({ ...foto, legenda: "Promoção de Ano-Novo" }, "instagram", "ig1")).not.toBe(h);
    expect(hashDaFoto({ ...foto, deliveryId: "d2" }, "instagram", "ig1")).not.toBe(h);
    expect(hashDaFoto({ ...foto, artes: [...foto.artes].reverse() }, "instagram", "ig1")).not.toBe(h);
    expect(hashDaFoto(foto, "facebook", "ig1")).not.toBe(h);
    expect(hashDaFoto(foto, "instagram", "ig2")).not.toBe(h);
  });
});

describe("pode programar", () => {
  const base: EntradaProgramar = {
    papel: "social",
    etapa: "agendado",
    clientApprovedAt: "2026-12-22T10:00:00Z",
    alteracaoPendente: false,
    arquivado: false,
    qtdArtes: 1,
    legenda: "Feliz Natal #natal",
    destinos: ["instagram", "facebook"],
    contas: { instagram: "ig1", facebook: "pg1" },
  };

  it("social programa post aprovado", () => {
    expect(podeProgramar(base)).toEqual({ ok: true });
  });

  it("designer não programa; tráfego programa como o social (regra do Roberto, 22/12)", () => {
    expect(podeProgramar({ ...base, papel: "designer" })).toEqual({ ok: false, motivo: "Só o social, o tráfego e a gestão programam posts." });
    expect(podeProgramar({ ...base, papel: "traffic" })).toEqual({ ok: true });
    // Sem aprovação do cliente o tráfego é barrado como o social: o "motivo escrito" é só da gestão.
    expect(podeProgramar({ ...base, papel: "traffic", clientApprovedAt: null, motivoSemAprovacao: "aprovou por áudio" }).ok).toBe(false);
  });

  it("sem aprovação: social não; gestão só com motivo escrito", () => {
    const sem = { ...base, clientApprovedAt: null };
    expect(podeProgramar(sem).ok).toBe(false);
    expect(podeProgramar({ ...sem, papel: "admin" }).ok).toBe(false);
    expect(podeProgramar({ ...sem, papel: "admin", motivoSemAprovacao: "aprovou por áudio" })).toEqual({ ok: true });
  });

  it("barra o que a Meta recusaria e diz o que fazer", () => {
    const r = podeProgramar({ ...base, qtdArtes: 11 });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.motivo).toMatch(/até 10/);
    expect(podeProgramar({ ...base, legenda: "x".repeat(2201) }).ok).toBe(false);
    expect(podeProgramar({ ...base, legenda: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ") }).ok).toBe(false);
    expect(podeProgramar({ ...base, qtdArtes: 0 }).ok).toBe(false);
  });

  it("destino sem conta no cadastro manda ligar a conta", () => {
    const r = podeProgramar({ ...base, contas: { instagram: "ig1", facebook: null } });
    expect(!r.ok && r.motivo).toMatch(/Página do Facebook/);
    expect(podeProgramar({ ...base, destinos: [] }).ok).toBe(false);
  });

  it("card fora da etapa, arquivado ou com alteração pendente não programa", () => {
    expect(podeProgramar({ ...base, etapa: "revisao" }).ok).toBe(false);
    expect(podeProgramar({ ...base, arquivado: true }).ok).toBe(false);
    expect(podeProgramar({ ...base, alteracaoPendente: true }).ok).toBe(false);
  });
});

describe("erros da Meta", () => {
  it("token caído pausa tudo", () => {
    expect(classificarErroMeta(190, 460)).toBe("token");
    expect(classificarErroMeta(102)).toBe("token");
  });

  it("limite de posts do Instagram é cota", () => {
    expect(classificarErroMeta(9, 2207042)).toBe("cota");
  });

  it("limite de chamadas, Meta fora e mídia em preparo são temporários", () => {
    for (const c of [1, 2, 4, 17, 32, 613, 9007, 80002]) expect(classificarErroMeta(c)).toBe("temporario");
    expect(classificarErroMeta(null, null, 503)).toBe("temporario");
    expect(classificarErroMeta(null, null, null)).toBe("temporario");
  });

  it("parâmetro e permissão de página são permanentes", () => {
    expect(classificarErroMeta(100, 33, 400)).toBe("permanente");
    expect(classificarErroMeta(10, null, 403)).toBe("permanente");
    expect(classificarErroMeta(200, null, 403)).toBe("permanente");
  });
});
