import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import HojeDoDesigner from "@/components/design/HojeDoDesigner";
import { agendaDoDesigner } from "@/lib/conteudo/fila-designer";

const tela = (estado?: "carregando" | "erro" | "pronto") =>
  render(<HojeDoDesigner agenda={agendaDoDesigner([], "2026-11-25")} hoje="2026-11-25" clientes={[]} estado={estado} />).container.textContent ?? "";

describe("Hoje do designer (Onda 3, 3.5): não carregou não é 'zerada'", () => {
  it("erro diz que não carregou", () => {
    expect(tela("erro")).not.toMatch(/zerada/i);
    expect(screen.getByRole("alert").textContent).toMatch(/Não consegui carregar/);
  });
  it("carregando não afirma nada", () => {
    expect(tela("carregando")).not.toMatch(/zerada/i);
    expect(screen.getByRole("status")).toBeTruthy();
  });
  it("pronto e sem nada: aí sim", () => { expect(tela("pronto")).toMatch(/zerada/i); });
});
