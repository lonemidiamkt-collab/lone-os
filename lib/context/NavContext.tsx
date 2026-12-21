"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";

const COLLAPSED_KEY = "lone-os-sidebar-collapsed";

interface NavContextValue {
  secondaryOpen: boolean;
  setSecondaryOpen: (v: boolean) => void;
  /** Tab to navigate to on the next page render — consumed by the page */
  pendingTab: string;
  setPendingTab: (v: string) => void;
  /** Currently active tab — set by the page, read by the sidebar to highlight active item */
  currentTab: string;
  setCurrentTab: (v: string) => void;
  /** Mobile sidebar visibility */
  mobileOpen: boolean;
  setMobileOpen: (v: boolean) => void;
  /** Preferência do usuário: menu principal recolhido (só ícones) no desktop. Salvo em localStorage. */
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (v: boolean) => void;
}

const NavContext = createContext<NavContextValue>({
  secondaryOpen: false,
  setSecondaryOpen: () => {},
  pendingTab: "",
  setPendingTab: () => {},
  currentTab: "",
  setCurrentTab: () => {},
  mobileOpen: false,
  setMobileOpen: () => {},
  sidebarCollapsed: false,
  setSidebarCollapsed: () => {},
});

export function NavProvider({ children }: { children: React.ReactNode }) {
  const [secondaryOpen, setSecondaryOpen] = useState(false);
  const [pendingTab, setPendingTab] = useState("");
  const [currentTab, setCurrentTab] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);
  // Padrão: expandido (ícone + nome). Lê a preferência salva depois de montar (evita divergência SSR).
  const [sidebarCollapsed, setCollapsedState] = useState(false);

  useEffect(() => {
    try { if (localStorage.getItem(COLLAPSED_KEY) === "1") setCollapsedState(true); } catch { /* ignora */ }
  }, []);

  const setSidebarCollapsed = useCallback((v: boolean) => {
    setCollapsedState(v);
    try { localStorage.setItem(COLLAPSED_KEY, v ? "1" : "0"); } catch { /* ignora */ }
  }, []);

  return (
    <NavContext.Provider value={{ secondaryOpen, setSecondaryOpen, pendingTab, setPendingTab, currentTab, setCurrentTab, mobileOpen, setMobileOpen, sidebarCollapsed, setSidebarCollapsed }}>
      {children}
    </NavContext.Provider>
  );
}

export const useNav = () => useContext(NavContext);
