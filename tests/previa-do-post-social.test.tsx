// tests/previa-do-post-social.test.tsx — 23/12/2026. A prévia ao lado do post solto: mostra a arte assim que
// enviada, o carrossel, a legenda com "mais" e troca entre Instagram e Facebook.
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import PreviaDoPostSocial from "@/components/conteudo/PreviaDoPostSocial";

const imgs = [{ tipo: "imagem" as const, url: "https://x/1.jpg", nome: "arte-1.jpg" }, { tipo: "imagem" as const, url: "https://x/2.jpg", nome: "arte-2.jpg" }];

describe("PreviaDoPostSocial", () => {
  it("sem arte: diz onde ela vai aparecer", () => {
    render(<PreviaDoPostSocial nome="Loja Exemplo" redes={["instagram"]} midias={[]} legenda="" data="" hora="" />);
    expect(screen.getByText("A arte aparece aqui assim que você enviar")).toBeTruthy();
    expect(screen.getByText("A legenda aparece aqui")).toBeTruthy();
  });

  it("carrossel: mostra a primeira, conta e anda com a seta", () => {
    render(<PreviaDoPostSocial nome="Loja Exemplo" redes={["instagram"]} midias={imgs} legenda="Oferta #natal" data="2026-12-24" hora="18:00" />);
    expect(screen.getByAltText("arte-1.jpg")).toBeTruthy();
    expect(screen.getByText("1/2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Próxima imagem" }));
    expect(screen.getByAltText("arte-2.jpg")).toBeTruthy();
    expect(screen.getByText("#natal")).toBeTruthy();
    expect(screen.getByText(/Programado · qui, 24\/12 às 18:00/)).toBeTruthy();
  });

  it("com as duas redes marcadas, troca para o Facebook", () => {
    render(<PreviaDoPostSocial nome="Loja Exemplo" redes={["instagram", "facebook"]} midias={imgs} legenda="Oi" data="" hora="" />);
    fireEvent.click(screen.getByRole("tab", { name: "Facebook" }));
    expect(screen.getByLabelText("Prévia no Facebook")).toBeTruthy();
    expect(screen.getByText("Curtir")).toBeTruthy();
  });

  it("legenda longa vem cortada com '… mais' e abre ao clicar", () => {
    render(<PreviaDoPostSocial nome="Loja" redes={["instagram"]} midias={[]} legenda={"x".repeat(300)} data="" hora="" />);
    fireEvent.click(screen.getByRole("button", { name: /mais/ }));
    expect(screen.queryByRole("button", { name: /mais/ })).toBeNull();
  });
});
