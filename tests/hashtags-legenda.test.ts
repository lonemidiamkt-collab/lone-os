// Hashtags e emojis da legenda do post solto (lib/conteudo/hashtags.ts).
import { describe, it, expect } from "vitest";
import { alternarHashtag, extrairHashtags, hashtagsDoCliente, inserirNoCursor, normalizarTag, temHashtag } from "@/lib/conteudo/hashtags";

describe("hashtags da legenda", () => {
  it("extrai com acento e normaliza o que a ficha guarda", () => {
    expect(extrairHashtags("Oi #Promoção e #loja_1! #")).toEqual(["#Promoção", "#loja_1"]);
    expect(normalizarTag(" ##moda praia")).toBe("#modapraia");
    expect(normalizarTag("#")).toBe("");
    expect(temHashtag("vem #Promocao", "#promoção")).toBe(true);
  });

  it("do cliente: as da ficha primeiro, depois as mais usadas sem repetir", () => {
    const r = hashtagsDoCliente({
      daFicha: ["#lojaexemplo #araruama", "moda"],
      legendas: ["#verao #LojaExemplo", "#verao #praia", "#verao", "#praia #novidade"],
    });
    expect(r.daFicha).toEqual(["#lojaexemplo", "#araruama", "#moda"]);
    expect(r.usadas).toEqual(["#verao", "#praia", "#novidade"]);
  });

  it("alternar: põe na linha de hashtags, numa linha nova ou tira", () => {
    expect(alternarHashtag("", "moda")).toBe("#moda");
    expect(alternarHashtag("Chegou a coleção!", "#moda")).toBe("Chegou a coleção!\n\n#moda");
    expect(alternarHashtag("Chegou!\n\n#moda", "#praia")).toBe("Chegou!\n\n#moda #praia");
    expect(alternarHashtag("Chegou!\n\n#moda #praia", "#MODA")).toBe("Chegou!\n\n#praia");
    expect(alternarHashtag("Chegou!\n\n#moda", "#moda")).toBe("Chegou!");
    expect(alternarHashtag("veja #modapraia", "#moda")).toBe("veja #modapraia\n\n#moda"); // não confunde prefixo
  });

  it("emoji entra no cursor ou no lugar da seleção", () => {
    expect(inserirNoCursor("Oi tudo", 2, 2, " 😊")).toEqual({ texto: "Oi 😊 tudo", cursor: 5 });
    expect(inserirNoCursor("Oi XX", 3, 5, "🔥")).toEqual({ texto: "Oi 🔥", cursor: 5 });
    expect(inserirNoCursor("Oi", 99, 99, "!")).toEqual({ texto: "Oi!", cursor: 3 });
  });
});
