"use client";

import { Toaster } from "sonner";
import { useTheme } from "next-themes";
import type React from "react";
import type { ComponentProps } from "react";

/** Toaster do sonner seguindo o tema atual (next-themes). */
export function ThemedToaster(props: ComponentProps<typeof Toaster>) {
  const { resolvedTheme } = useTheme();
  return (
    <Toaster
      theme={(resolvedTheme as "light" | "dark") ?? "dark"}
      // Toasts neutros seguem os tokens do tema (popover), não o cinza padrão do sonner
      style={{
        "--normal-bg": "oklch(var(--popover))",
        "--normal-text": "oklch(var(--popover-foreground))",
        "--normal-border": "var(--border)",
        fontFamily: "var(--font-sans), ui-sans-serif, system-ui, sans-serif",
      } as React.CSSProperties}
      {...props}
    />
  );
}
