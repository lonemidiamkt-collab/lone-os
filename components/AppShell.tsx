"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { RoleProvider, useRole } from "@/lib/context/RoleContext";
import { AppStateProvider } from "@/lib/context/AppStateContext";
import { NavProvider, useNav } from "@/lib/context/NavContext";
import Sidebar from "@/components/Sidebar";
import LoginScreen from "@/components/LoginScreen";
import ErrorBoundary from "@/components/ErrorBoundary";
import { Logo } from "@/components/ui/Logo";
import { Menu } from "lucide-react";
import NotificationToast from "@/components/NotificationToast";
import NotificationCenter from "@/components/NotificationCenter";
import ScheduledNoticePopup from "@/components/ScheduledNoticePopup";
import GlobalSearch from "@/components/GlobalSearch";
import KeyboardShortcuts from "@/components/KeyboardShortcuts";
import OnboardingTour from "@/components/OnboardingTour";
import SessionTimeout from "@/components/SessionTimeout";
import RealtimeToast from "@/components/RealtimeToast";

// Routes that have a secondary sidebar (240px extra)
const SECONDARY_ROUTES = ["/traffic", "/social", "/design", "/clients"];

function AuthGate({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, hydrated } = useRole();

  if (!hydrated) {
    return (
      <div className="min-h-screen bg-background dark:bg-transparent flex items-center justify-center">
        <Logo className="w-12 h-12 animate-pulse" priority />
      </div>
    );
  }

  if (!isAuthenticated) return <LoginScreen />;
  return <>{children}</>;
}

function MainLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { secondaryOpen, mobileOpen, setMobileOpen, sidebarCollapsed } = useNav();
  // Meta token expiry check is handled by useMetaConnection (Supabase-backed)

  // Menu principal: 224px expandido / 72px recolhido. Com painel secundário (240px) aberto,
  // o principal recolhe sozinho para 72px (ver Sidebar) → 312px no total. O conteúdo é empurrado, nunca sobreposto.
  const hasSecondaryRoute = SECONDARY_ROUTES.some(
    (r) => pathname === r || pathname.startsWith(r + "/")
  );
  const showSecondary = hasSecondaryRoute && secondaryOpen;

  // Dynamic left offset for main content
  const contentOffset = showSecondary ? "lg:pl-[312px]" : sidebarCollapsed ? "lg:pl-[72px]" : "lg:pl-[224px]";

  return (
    <div className="flex min-h-screen bg-background dark:bg-transparent relative">
      {/* Ambient glows removed — sober premium aesthetic */}

      {/* Mobile hamburger */}
      <button
        className="lg:hidden fixed top-3 left-3 z-[101] w-10 h-10 rounded-xl bg-card border border-border flex items-center justify-center"
        aria-label="Abrir menu"
        onClick={() => setMobileOpen(!mobileOpen)}
      >
        <Menu size={18} className="text-foreground" />
      </button>

      {/* Double Sidebar */}
      <Sidebar />

      {/* Notification bell — fixed top-right */}
      <div className="fixed top-3.5 right-4 lg:right-6 z-[120]">
        <NotificationCenter />
      </div>

      {/* Main content — shifts right when secondary is open */}
      <main
        className={[
          "flex-1 flex flex-col overflow-auto w-full",
          "transition-all duration-[400ms] ease-[cubic-bezier(0.16,1,0.3,1)] will-change-[padding]",
          contentOffset,
        ].join(" ")}
      >
        <ErrorBoundary>
          {children}
        </ErrorBoundary>
      </main>
    </div>
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <RoleProvider>
      <AuthGate>
        <AppStateProvider>
          <NavProvider>
            <MainLayout>{children}</MainLayout>
            {/* Toast único (canto inferior direito). RealtimeToast só alimenta o store, não desenha. */}
            <NotificationToast />
            <RealtimeToast />
            <ScheduledNoticePopup />
            <GlobalSearch />
            <KeyboardShortcuts />
            <OnboardingTour />
            <SessionTimeout />
          </NavProvider>
        </AppStateProvider>
      </AuthGate>
    </RoleProvider>
  );
}
