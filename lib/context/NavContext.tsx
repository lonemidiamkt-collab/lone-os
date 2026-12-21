"use client";

import { createContext, useContext, useEffect, useState } from "react";

/** Largura da barra principal em cada estado — quem posiciona algo à direita dela usa isto. */
export const SIDEBAR_W = 72;
export const SIDEBAR_W_EXPANDED = 232;

interface NavContextValue {
  secondaryOpen: boolean;
  setSecondaryOpen: (v: boolean) => void;
  /** Menu com os nomes à mostra (232px, o padrão) em vez de só ícones (72px). */
  sidebarExpanded: boolean;
  setSidebarExpanded: (v: boolean) => void;
  /** Tab to navigate to on the next page render — consumed by the page */
  pendingTab: string;
  setPendingTab: (v: string) => void;
  /** Currently active tab — set by the page, read by the sidebar to highlight active item */
  currentTab: string;
  setCurrentTab: (v: string) => void;
  /** Mobile sidebar visibility */
  mobileOpen: boolean;
  setMobileOpen: (v: boolean) => void;
}

const NavContext = createContext<NavContextValue>({
  secondaryOpen: false,
  setSecondaryOpen: () => {},
  sidebarExpanded: false,
  setSidebarExpanded: () => {},
  pendingTab: "",
  setPendingTab: () => {},
  currentTab: "",
  setCurrentTab: () => {},
  mobileOpen: false,
  setMobileOpen: () => {},
});

export function NavProvider({ children }: { children: React.ReactNode }) {
  const [secondaryOpen, setSecondaryOpen] = useState(false);
  const [pendingTab, setPendingTab] = useState("");
  const [currentTab, setCurrentTab] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);

  // Começa fechado nos dois lados (servidor e cliente) e só então lê a preferência — ler o
  // localStorage direto no useState quebraria a hidratação do Next.
  // Menu único (dez/2026): com os nomes é o padrão; só fica recolhido para quem recolheu. Chave nova —
  // a antiga guardava "0" para todo mundo, que era o padrão do rail de ícones.
  const [sidebarExpanded, setSidebarExpandedState] = useState(true);
  useEffect(() => {
    try { if (localStorage.getItem("lone:menu-recolhido") === "1") setSidebarExpandedState(false); } catch { /* modo privado */ }
  }, []);
  const setSidebarExpanded = (v: boolean) => {
    setSidebarExpandedState(v);
    try { localStorage.setItem("lone:menu-recolhido", v ? "0" : "1"); } catch { /* modo privado */ }
  };

  return (
    <NavContext.Provider value={{ secondaryOpen, setSecondaryOpen, sidebarExpanded, setSidebarExpanded, pendingTab, setPendingTab, currentTab, setCurrentTab, mobileOpen, setMobileOpen }}>
      {children}
    </NavContext.Provider>
  );
}

export const useNav = () => useContext(NavContext);
