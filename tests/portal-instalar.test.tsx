// tests/portal-instalar.test.tsx — convite para instalar o Painel de Resultados e o service worker
// (lib/portal/instalar.ts, components/portal/PortalInstalar, public/sw.js). Leva 4, 19/11/2026.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { CHAVE_DISPENSADO, modoNoIphone } from "@/lib/portal/instalar";
import PortalInstalar from "@/components/portal/PortalInstalar";

const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const CHROME_IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1";
const INSTAGRAM = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const IPAD_COMO_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";

describe("o que dizer no iPhone", () => {
  it("Safari instala; outro navegador ou aplicativo precisa abrir no Safari", () => {
    expect(modoNoIphone(SAFARI, { instalado: false })).toBe("safari");
    expect(modoNoIphone(CHROME_IOS, { instalado: false })).toBe("outro");
    expect(modoNoIphone(INSTAGRAM, { instalado: false })).toBe("outro");
  });

  it("já instalado, Android e computador: nada (no Android quem avisa é o navegador)", () => {
    expect(modoNoIphone(SAFARI, { instalado: true })).toBe("nenhum");
    expect(modoNoIphone(ANDROID, { instalado: false })).toBe("nenhum");
    expect(modoNoIphone(IPAD_COMO_MAC, { instalado: false, pontosDeToque: 0 })).toBe("nenhum"); // é um Mac
  });

  it("iPad que se apresenta como Mac é reconhecido pela tela de toque", () => {
    expect(modoNoIphone(IPAD_COMO_MAC, { instalado: false, pontosDeToque: 5 })).toBe("safari");
  });
});

function comNavegador(ua: string) {
  Object.defineProperty(window.navigator, "userAgent", { value: ua, configurable: true });
}

describe("o cartão de instalar", () => {
  const uaOriginal = window.navigator.userAgent;
  beforeEach(() => {
    window.localStorage.clear();
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null, addListener() {}, removeListener() {},
      addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => comNavegador(uaOriginal));

  it("computador sem convite do navegador: não aparece", () => {
    const { container } = render(<PortalInstalar />);
    expect(container).toBeEmptyDOMElement();
  });

  it("iPhone no Safari: mostra o caminho; 'Agora não' guarda a escolha e dá para trazer de volta", () => {
    comNavegador(SAFARI);
    render(<PortalInstalar />);
    expect(screen.getByText("Adicionar à Tela de Início")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Instalar" })).toBeNull(); // no iPhone não existe botão

    fireEvent.click(screen.getByRole("button", { name: "Agora não" }));
    expect(screen.queryByText("Adicionar à Tela de Início")).toBeNull();
    expect(window.localStorage.getItem(CHAVE_DISPENSADO)).toBe("1");

    fireEvent.click(screen.getByRole("button", { name: "Colocar o painel na tela do celular" }));
    expect(screen.getByText("Adicionar à Tela de Início")).toBeInTheDocument();
    expect(window.localStorage.getItem(CHAVE_DISPENSADO)).toBeNull();
  });

  it("quem já dispensou vê só o link discreto na próxima visita", () => {
    comNavegador(SAFARI);
    window.localStorage.setItem(CHAVE_DISPENSADO, "1");
    render(<PortalInstalar />);
    expect(screen.queryByText("Adicionar à Tela de Início")).toBeNull();
    expect(screen.getByRole("button", { name: "Colocar o painel na tela do celular" })).toBeInTheDocument();
  });

  it("iPhone fora do Safari: manda abrir no Safari; cópia que falha aparece como falha", async () => {
    comNavegador(INSTAGRAM);
    Object.defineProperty(window.navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("negado")) }, configurable: true });
    render(<PortalInstalar />);
    expect(screen.getByText(/só funciona pelo/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Copiar link/ })); });
    expect(screen.getByRole("alert")).toHaveTextContent("Não consegui copiar");
    expect(screen.queryByText("Link copiado.")).toBeNull();
  });

  it("Android: o botão Instalar abre o convite do navegador; recusar tira o cartão", async () => {
    render(<PortalInstalar />);
    const prompt = vi.fn().mockResolvedValue(undefined);
    const evento = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome: "dismissed" as const }) });
    act(() => { window.dispatchEvent(evento); });
    expect(evento.defaultPrevented).toBe(true); // o convite é nosso, não a faixa automática do navegador

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Instalar" })); });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Instalar" })).toBeNull();
    expect(window.localStorage.getItem(CHAVE_DISPENSADO)).toBe("1");
  });
});

// ── Service worker: não intercepta nenhuma abertura (11/12/2026) ──
// Até a v2 ele buscava a abertura do portal com fetch() e mostrava "Sem conexão" quando esse fetch falhava — no
// iPhone, com internet, por causa do 307 do link sem hífens dentro do SW. Agora o navegador abre tudo sozinho.
describe("service worker", () => {
  type Evento = { request: { mode: string; url: string }; respondWith: (r: Promise<unknown>) => void; waitUntil: (p: Promise<unknown>) => void };
  type Ouvinte = (e: Evento) => void;
  function carregar(rede: () => Promise<unknown>, onLine = true) {
    const ouvintes: Record<string, Ouvinte> = {};
    const caches = {
      open: vi.fn(async () => ({ add: async () => {} })),
      keys: async () => ["lone-os-v1", "lone-os-v2"],
      delete: vi.fn(async () => true),
      match: vi.fn(async () => ({ nome: "tela-sem-conexao" })),
    };
    const self = { addEventListener: (t: string, f: Ouvinte) => { ouvintes[t] = f; }, skipWaiting: vi.fn(async () => {}), clients: { claim: vi.fn(async () => {}) }, navigator: { onLine } };
    vm.runInNewContext(readFileSync(join(process.cwd(), "public/sw.js"), "utf8"), { self, caches, fetch: rede, URL, Request: class { constructor(public url: string) {} }, Response: { error: () => "erro" } });
    return { ouvintes, caches, self };
  }
  /** Dispara o "fetch" e diz se o SW respondeu (interceptou). */
  const interceptou = (o: Ouvinte, mode: string, url: string) => {
    let respondeu = false;
    o({ request: { mode, url }, respondWith: () => { respondeu = true; }, waitUntil: () => {} });
    return respondeu;
  };

  it("com rede, não intercepta a abertura do portal: link inteiro, sem hífens, cortado ou com aba", () => {
    const rede = vi.fn(() => Promise.resolve("da-rede"));
    const { ouvintes, caches } = carregar(rede);
    for (const url of [
      "https://resultados.lonemidia.com/portal/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
      "https://resultados.lonemidia.com/portal/0a1b2c3d4e5f4a6b8c7d9e0f1a2b3c4d",
      "https://resultados.lonemidia.com/portal/b6c1fcab",
      "https://resultados.lonemidia.com/portal/abc?aba=google",
    ]) expect(interceptou(ouvintes.fetch, "navigate", url)).toBe(false);
    expect(rede).not.toHaveBeenCalled();
    expect(caches.match).not.toHaveBeenCalled();
  });

  it("sem rede também não intercepta: nunca mais a tela 'Sem conexão' do SW", () => {
    const rede = vi.fn(() => Promise.reject(new Error("offline")));
    const { ouvintes, caches } = carregar(rede, false);
    expect(interceptou(ouvintes.fetch, "navigate", "https://resultados.lonemidia.com/portal/0a1b2c3d4e5f4a6b8c7d9e0f1a2b3c4d")).toBe(false);
    expect(rede).not.toHaveBeenCalled();
    expect(caches.match).not.toHaveBeenCalled();
  });

  it("painel do time, API e arquivos não passam pelo service worker", () => {
    const { ouvintes } = carregar(() => Promise.reject(new Error("offline")));
    expect(interceptou(ouvintes.fetch, "navigate", "https://painel.lonemidia.com/clients")).toBe(false);
    expect(interceptou(ouvintes.fetch, "cors", "https://resultados.lonemidia.com/api/portal/abc/snapshot")).toBe(false);
    expect(interceptou(ouvintes.fetch, "no-cors", "https://resultados.lonemidia.com/portal/abc/manifest.webmanifest")).toBe(false);
  });

  it("ao instalar não guarda nada e assume o lugar do SW velho na hora", async () => {
    const { ouvintes, caches, self } = carregar(() => Promise.resolve("ok"));
    let espera: Promise<unknown> = Promise.resolve();
    ouvintes.install({ request: { mode: "", url: "" }, respondWith: () => {}, waitUntil: (p) => { espera = p; } });
    await espera;
    expect(self.skipWaiting).toHaveBeenCalled();
    expect(caches.open).not.toHaveBeenCalled();
  });

  it("versão nova (v3) e, ao ativar, apaga os caches das versões antigas e assume as abas", async () => {
    expect(readFileSync(join(process.cwd(), "public/sw.js"), "utf8")).toContain('"lone-os-v3"');
    const { ouvintes, caches, self } = carregar(() => Promise.resolve("ok"));
    let espera: Promise<unknown> = Promise.resolve();
    ouvintes.activate({ request: { mode: "", url: "" }, respondWith: () => {}, waitUntil: (p) => { espera = p; } });
    await espera;
    expect(caches.delete).toHaveBeenCalledWith("lone-os-v1");
    expect(caches.delete).toHaveBeenCalledWith("lone-os-v2");
    expect(self.clients.claim).toHaveBeenCalled();
  });
});
