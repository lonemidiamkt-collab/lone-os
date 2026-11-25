// Onda 2 (2.5, 2.6, 2.11): acessos, marca e onboarding só dizem "salvo" depois do servidor; erro de carga ≠ "nenhum".
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Client, ClientAccess, OnboardingItem } from "@/lib/types";

const m = vi.hoisted(() => ({ chamar: vi.fn(), toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));
vi.mock("@/lib/api/chamar", () => ({ chamar: m.chamar }));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/lib/supabase/client", () => ({ supabase: {}, REALTIME_ENABLED: false }));
vi.mock("@/lib/supabase/authed-fetch", () => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/context/RoleContext", () => ({ useRole: () => ({ role: "social", currentUser: "Sol" }) }));

const { useOperationalStore } = await import("@/stores/useOperationalStore");
const { default: AcessosTab } = await import("@/components/social/AcessosTab");
const { default: OnboardingTab } = await import("@/components/social/OnboardingTab");
const { mudancasDeAcesso } = await import("@/lib/clients/mudancas-acesso");

const SEM = { onboarding: null, acessos: null, marca: null };
const cli = (id: string, name: string) => ({ id, name, status: "onboarding", assignedSocial: "Sol" }) as unknown as Client;
const acesso: ClientAccess = { clientId: "a", instagramLogin: "@padaria", instagramPassword: "velha", canvaLink: "https://canva/x" };
const recusa = { ok: false, status: 500, data: null, erro: "o banco não gravou os acessos (timeout)." };
beforeEach(() => {
  m.chamar.mockReset(); m.toast.error.mockReset(); m.toast.warning.mockReset();
  useOperationalStore.setState({ clientAccess: { a: acesso }, onboarding: {}, creativeAssets: {}, erros: SEM, initialized: true });
  vi.restoreAllMocks();
});

describe("o que mudou", () => {
  it("só o que mudou; apagar vira null; espaço não é mudança", () => {
    expect(mudancasDeAcesso({ a: "1", b: "2", c: "" }, { a: "1 ", b: "", c: "x" })).toEqual({ b: null, c: "x" });
  });
});

describe("Acessos", () => {
  const abrir = (onSave = vi.fn(async () => ({ aviso: null as string | null })), erroCarga: string | null = null) => {
    render(<AcessosTab clients={[cli("a", "Padaria"), cli("b", "Oficina")]} clientAccess={useOperationalStore.getState().clientAccess} onSave={onSave} isAdmin={false} erroCarga={erroCarga} />);
    return onSave;
  };
  const salvar = () => fireEvent.click(screen.getByRole("button", { name: /Salvar/ }));

  it("apagar um campo envia null, e só ele; 'Salvo!' só depois", async () => {
    let soltar!: () => void;
    const onSave = abrir(vi.fn(() => new Promise<{ aviso: string | null }>((ok) => { soltar = () => ok({ aviso: null }); })));
    fireEvent.click(screen.getByRole("button", { name: "Editar Acessos" }));
    fireEvent.change(screen.getByLabelText("Canva Link"), { target: { value: "" } });
    salvar();
    expect(onSave).toHaveBeenCalledWith("a", { canvaLink: null });
    expect(screen.queryByText("Salvo!")).not.toBeInTheDocument();
    soltar();
    expect(await screen.findByText("Salvo!")).toBeInTheDocument();
  });
  it("falhou: diz o motivo e o que foi digitado continua no campo", async () => {
    abrir(vi.fn(async () => { throw new Error("o banco recusou."); }));
    fireEvent.click(screen.getByRole("button", { name: "Editar Acessos" }));
    fireEvent.change(screen.getByLabelText("Instagram Senha"), { target: { value: "nova" } });
    salvar();
    expect(await screen.findByRole("alert")).toHaveTextContent(/o banco recusou\..*continua aqui/);
    expect(screen.getByLabelText("Instagram Senha")).toHaveValue("nova");
    expect(screen.queryByText("Salvo!")).not.toBeInTheDocument();
  });
  it("gravou só em parte: não diz 'Salvo!', o formulário fica e salvar de novo reenvia", async () => {
    const onSave = abrir(vi.fn(async () => ({ aviso: "a senha não chegou ao Cofre." })));
    fireEvent.click(screen.getByRole("button", { name: "Editar Acessos" }));
    fireEvent.change(screen.getByLabelText("Instagram Senha"), { target: { value: "nova" } });
    salvar();
    expect(await screen.findByRole("alert")).toHaveTextContent(/não chegou ao Cofre/);
    expect(screen.queryByText("Salvo!")).not.toBeInTheDocument();
    salvar();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave).toHaveBeenLastCalledWith("a", { instagramPassword: "nova" });
  });
  it("abrir outro cliente com edição no meio pergunta antes", () => {
    const perguntar = vi.spyOn(window, "confirm").mockReturnValue(false);
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "Editar Acessos" }));
    fireEvent.change(screen.getByLabelText("Instagram Login"), { target: { value: "@outra" } });
    fireEvent.click(screen.getByRole("button", { name: "Preencher Acessos" }));
    expect(perguntar).toHaveBeenCalled();
    expect(screen.getByLabelText("Instagram Login")).toHaveValue("@outra");
  });
  it("não carregou: não diz 'nenhum acesso' e não deixa preencher às cegas", () => {
    abrir(undefined, "timeout");
    expect(screen.getByRole("alert")).toHaveTextContent(/Não consegui carregar os acessos/);
    expect(screen.queryByText(/Nenhum acesso cadastrado/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preencher Acessos" })).toBeDisabled();
  });
});

describe("store", () => {
  it("acesso recusado: lança e a tela continua com o que está gravado", async () => {
    m.chamar.mockResolvedValue(recusa);
    await expect(useOperationalStore.getState().updateClientAccess("b", { instagramLogin: "@x" }, "Sol")).rejects.toThrow(/o banco não gravou/);
    expect(useOperationalStore.getState().clientAccess).toEqual({ a: acesso });
  });
  it("acesso gravado: apagado some, o resto fica, e o aviso do servidor volta", async () => {
    m.chamar.mockResolvedValue({ ok: true, status: 200, erro: null, data: { ok: true, aviso: "gestão não atualizou" } });
    expect(await useOperationalStore.getState().updateClientAccess("a", { canvaLink: null }, "Sol")).toEqual({ aviso: "gestão não atualizou" });
    expect(useOperationalStore.getState().clientAccess.a).toMatchObject({ instagramLogin: "@padaria", canvaLink: undefined, updatedBy: "Sol" });
  });
  it("marca: recusa lança; gravou mas a lista não voltou, soma em vez de zerar", async () => {
    const antiga = { id: "1", clientId: "a", type: "logo" as const, url: "u", label: "L", uploadedBy: "Sol", uploadedAt: "2026-11-01" };
    const nova = { clientId: "a", type: "logo" as const, url: "n", label: "N", uploadedBy: "Sol", uploadedAt: "2026-11-25" };
    useOperationalStore.setState({ creativeAssets: { a: [antiga] } });
    m.chamar.mockResolvedValueOnce({ ok: false, status: 500, data: null, erro: "o banco não gravou a referência (x)." });
    await expect(useOperationalStore.getState().addCreativeAsset(nova)).rejects.toThrow(/não gravou a referência/);
    expect(useOperationalStore.getState().creativeAssets.a).toEqual([antiga]);
    m.chamar.mockResolvedValueOnce({ ok: true, status: 200, erro: null, data: { creativeAssets: null } });
    await useOperationalStore.getState().addCreativeAsset(nova);
    expect(useOperationalStore.getState().creativeAssets.a.map((x) => x.url)).toEqual(["n", "u"]);
  });
  it("parte que não carregou mantém o que havia na tela, com o motivo", async () => {
    const item = { id: "i", label: "Contrato", completed: false } as OnboardingItem;
    useOperationalStore.setState({ onboarding: { a: [item] }, initialized: false });
    m.chamar.mockResolvedValue({ ok: true, status: 200, erro: null, data: {
      timeline: {}, onboardingItems: null, tasks: [], notices: [], creativeAssets: {}, socialProofs: {}, quinzReports: [], moodEntries: {}, clientAccess: null,
      erros: { onboarding: "timeout", acessos: "timeout", marca: null },
    } });
    await useOperationalStore.getState().recarregar();
    const s = useOperationalStore.getState();
    expect(s.onboarding).toEqual({ a: [item] });
    expect(s.clientAccess).toEqual({ a: acesso });
    expect(s.erros).toEqual({ onboarding: "timeout", acessos: "timeout", marca: null });
    // Com erro tenta de novo sozinho, mas cada vez mais espaçado (o casco chama init a cada 45 s).
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const depoisDe = async (ms: number) => { vi.setSystemTime(Date.now() + ms); await useOperationalStore.getState().init(); return m.chamar.mock.calls.length; };
    expect(await depoisDe(0)).toBe(1);
    expect(await depoisDe(46_000)).toBe(2);
    expect(await depoisDe(46_000)).toBe(2);
    expect(await depoisDe(46_000)).toBe(3);
    vi.useRealTimers();
  });
  it("marcou no meio da carga: a resposta velha não desmarca; os outros clientes entram", async () => {
    const item = (id: string, completed: boolean) => ({ id, label: id, completed }) as OnboardingItem;
    useOperationalStore.setState({ onboarding: { a: [item("i", false)] } });
    let soltar!: (v: unknown) => void;
    m.chamar.mockImplementation((u: string) => (u === "/api/data/operational" ? new Promise((f) => { soltar = f; }) : Promise.resolve({ ok: true, status: 200, erro: null, data: { ok: true } })));
    const carga = useOperationalStore.getState().recarregar();
    await useOperationalStore.getState().toggleOnboardingItem("a", "i", "Sol");
    soltar({ ok: true, status: 200, erro: null, data: { timeline: {}, onboardingItems: { a: [item("i", false)], b: [item("j", false)] }, tasks: [], notices: [], creativeAssets: {}, socialProofs: {}, quinzReports: [], moodEntries: {}, clientAccess: {} } });
    await carga;
    const o = useOperationalStore.getState().onboarding;
    expect(o.a[0].completed).toBe(true);
    expect(o.b).toHaveLength(1);
  });
});

describe("Onboarding", () => {
  const item = (id: string, completed: boolean) => ({ id, label: id, completed }) as OnboardingItem;
  const abrir = (items: OnboardingItem[] | undefined) => {
    useOperationalStore.setState({ onboarding: items ? { a: items } : {} });
    const pronto = vi.fn();
    render(<OnboardingTab clients={[cli("a", "Padaria")]} onCompleto={pronto} />);
    return pronto;
  };
  it("comemora só depois de gravar a última etapa", async () => {
    let soltar!: (v: unknown) => void;
    m.chamar.mockImplementation(() => new Promise((ok) => { soltar = ok; }));
    const pronto = abrir([item("Contrato", true), item("Acessos", false)]);
    fireEvent.click(screen.getAllByRole("checkbox")[1]);
    await new Promise((r) => setTimeout(r, 10));
    expect(pronto).not.toHaveBeenCalled();
    soltar({ ok: true, status: 200, erro: null, data: { ok: true } });
    await waitFor(() => expect(pronto).toHaveBeenCalledTimes(1));
  });
  it("marcou as duas últimas seguidas: grava as duas e comemora uma vez, no fim", async () => {
    const soltar: ((v: unknown) => void)[] = [];
    m.chamar.mockImplementation(() => new Promise((f) => { soltar.push(f); }));
    const pronto = abrir([item("Contrato", false), item("Acessos", false)]);
    screen.getAllByRole("checkbox").forEach((c) => fireEvent.click(c));
    expect(m.chamar).toHaveBeenCalledTimes(2);
    const sim = { ok: true, status: 200, erro: null, data: { ok: true } };
    soltar[0](sim);
    await new Promise((r) => setTimeout(r, 10));
    expect(pronto).not.toHaveBeenCalled();
    soltar[1](sim);
    await waitFor(() => expect(pronto).toHaveBeenCalledTimes(1));
  });
  it("a gravação falhou: não comemora, a etapa volta e o erro aparece", async () => {
    m.chamar.mockResolvedValue(recusa);
    const pronto = abrir([item("Acessos", false)]);
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(m.toast.error).toHaveBeenCalled());
    expect(pronto).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });
  it("não carregou: diz isso, nunca '0/0 etapas'", () => {
    useOperationalStore.setState({ erros: { ...SEM, onboarding: "timeout" } });
    abrir(undefined);
    expect(screen.getByRole("alert")).toHaveTextContent(/Não consegui carregar as etapas/);
    expect(screen.queryByText(/0\/0/)).not.toBeInTheDocument();
  });
});
