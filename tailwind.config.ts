import type { Config } from "tailwindcss";
import typography from "@tailwindcss/typography";

// Cores lone-* vêm de CSS vars em hex/rgba. color-mix permite usar
// modificador de opacidade (bg-lone-danger/10, border-lone-brand/20…),
// que antes era descartado silenciosamente pelo Tailwind.
const lone = (v: string) =>
  `color-mix(in srgb, var(${v}) calc(<alpha-value> * 100%), transparent)`;

const config: Config = {
  // Tema via classe .dark no <html> (next-themes). :root = light, .dark = dark.
  darkMode: "class",
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        /* Override zinc palette → Cyber-Dark (Black & Blue) */
        /* zinc → neutros azul-marinho (telas legadas herdam o tema) */
        zinc: {
          50:  "#EEF1F7",
          100: "#DDE2EC",
          200: "#C5CCDB",
          300: "#A9B3C9",
          400: "#8E9AB4",
          500: "#6E7B98",
          600: "#3A4B75",
          700: "#2A3D69",
          800: "#21335C",
          900: "#1B2B50",
          950: "#14213D",
        },
        background: "oklch(var(--background) / <alpha-value>)",
        foreground: "oklch(var(--foreground) / <alpha-value>)",
        card: {
          DEFAULT: "oklch(var(--card) / <alpha-value>)",
          foreground: "oklch(var(--card-foreground) / <alpha-value>)",
        },
        popover: {
          DEFAULT: "oklch(var(--popover) / <alpha-value>)",
          foreground: "oklch(var(--popover-foreground) / <alpha-value>)",
        },
        primary: {
          DEFAULT: "oklch(var(--primary) / <alpha-value>)",
          foreground: "oklch(var(--primary-foreground) / <alpha-value>)",
        },
        brand: "oklch(var(--brand) / <alpha-value>)",
        secondary: {
          DEFAULT: "oklch(var(--secondary) / <alpha-value>)",
          foreground: "oklch(var(--secondary-foreground) / <alpha-value>)",
        },
        muted: {
          DEFAULT: "oklch(var(--muted) / <alpha-value>)",
          foreground: "oklch(var(--muted-foreground) / <alpha-value>)",
        },
        accent: {
          DEFAULT: "oklch(var(--accent) / <alpha-value>)",
          foreground: "oklch(var(--accent-foreground) / <alpha-value>)",
        },
        destructive: {
          DEFAULT: "oklch(var(--destructive) / <alpha-value>)",
          foreground: "oklch(var(--destructive-foreground) / <alpha-value>)",
        },
        border: "var(--border)",
        input: "var(--input)",
        ring: "var(--ring)",
        surface: "oklch(var(--muted) / <alpha-value>)",

        // ── Design System v2 — cores lone-* ──────────────────
        // Todas referenciam CSS vars --lone-* definidos em globals.css.
        // Prefixo lone- garante zero colisão com cores existentes.
        lone: {
          bg: {
            primary:  lone("--lone-bg-primary"),
            card:     lone("--lone-bg-card"),
            elevated: lone("--lone-bg-elevated"),
          },
          border: {
            DEFAULT: lone("--lone-border-default"),
            strong:  lone("--lone-border-strong"),
          },
          text: {
            primary:   lone("--lone-text-primary"),
            secondary: lone("--lone-text-secondary"),
            tertiary:  lone("--lone-text-tertiary"),
            disabled:  lone("--lone-text-disabled"),
          },
          brand: {
            DEFAULT: lone("--lone-brand-primary"),
            soft:    lone("--lone-brand-soft"),
            "bg-soft": lone("--lone-brand-bg-soft"),
          },
          danger:  lone("--lone-danger"),
          warning: lone("--lone-warning"),
          success: lone("--lone-success"),
          info:    lone("--lone-info"),
        },

        sidebar: {
          DEFAULT: "oklch(var(--sidebar) / <alpha-value>)",
          foreground: "oklch(var(--sidebar-foreground) / <alpha-value>)",
          primary: "oklch(var(--sidebar-primary) / <alpha-value>)",
          "primary-foreground": "oklch(var(--sidebar-primary-foreground) / <alpha-value>)",
          accent: "oklch(var(--sidebar-accent) / <alpha-value>)",
          "accent-foreground": "oklch(var(--sidebar-accent-foreground) / <alpha-value>)",
          border: "var(--sidebar-border)",
          ring: "var(--sidebar-ring)",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        xl: "1rem",
        "2xl": "1.25rem",
        "3xl": "1.5rem",
      },
      fontFamily: {
        // Sistema existente — intacto
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        // Design System v2
        // font-inter / font-jetbrains agora apontam para a fonte de interface
        // (DM Sans): uma família só no sistema inteiro. Números ganham
        // tabular-nums via .font-jetbrains no globals.css. `font-mono`
        // continua JetBrains Mono (código, tokens, IDs).
        inter:      ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono:       ["var(--font-jetbrains-mono)", "ui-monospace", "monospace"],
        jetbrains:  ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      fontSize: {
        // ── Tipografia lone-* (Design System v2) ──────────────
        // Coexiste com os tamanhos Tailwind existentes (sm, base, lg…)
        "lone-hero":    ["28px", { lineHeight: "1.1",  fontWeight: "500" }],
        "lone-h1":      ["22px", { lineHeight: "1.2",  fontWeight: "500" }],
        "lone-h2":      ["15px", { lineHeight: "1.3",  fontWeight: "500" }],
        "lone-body":    ["13px", { lineHeight: "1.5",  fontWeight: "400" }],
        "lone-caption": ["11px", { lineHeight: "1.4",  fontWeight: "400" }],
        "lone-eyebrow": ["10px", { lineHeight: "1.4",  fontWeight: "500",
                                    letterSpacing: "1.5px" }],
      },
      animation: {
        "fade-in": "fadeIn 0.3s ease-out",
        "slide-up": "slideUp 0.3s ease-out",
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
      },
      keyframes: {
        fadeIn: { from: { opacity: "0" }, to: { opacity: "1" } },
        slideUp: {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
      },
    },
  },
  plugins: [typography],
};

export default config;
