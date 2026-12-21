"use client";

import { useEffect, useRef, useState } from "react";
import { User } from "lucide-react";

export type AvatarType = "knight" | "archer" | "mage" | "king" | "queen" | "shield" | "dragon" | "orc" | "rogue" | "smith" | "golem";

interface AvatarProps {
  type: AvatarType;
  size?: number;
  className?: string;
  glow?: boolean;
  /** Nome do usuário — usado para mostrar as iniciais se a imagem não carregar. */
  name?: string;
}

// Avatar image paths (PNG in /public/avatars/)
// Fallback to initials if image not found
const AVATAR_IMAGES: Record<AvatarType, string> = {
  knight: "/avatars/knight.png",
  archer: "/avatars/archer.png",
  mage: "/avatars/mage.png",
  king: "/avatars/king.png",
  queen: "/avatars/queen.png",
  shield: "/avatars/shield.png",
  dragon: "/avatars/dragon.png",
  orc: "/avatars/orc.png",
  rogue: "/avatars/rogue.png",
  smith: "/avatars/smith.png",
  golem: "/avatars/golem.png",
};

// Fallback quando a imagem não carrega: iniciais do usuário (se informado) ou ícone neutro.
function initialsOf(name?: string): string {
  if (!name) return "";
  const parts = name.trim().split(/[\s@._-]+/).filter(Boolean);
  if (parts.length === 0) return "";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? "" : "";
  return (first + last).toUpperCase();
}

export const AVATAR_OPTIONS: { type: AvatarType; label: string; adminOnly?: boolean }[] = [
  { type: "king", label: "Rei", adminOnly: true },
  { type: "queen", label: "Rainha", adminOnly: true },
  { type: "knight", label: "Cavaleiro" },
  { type: "archer", label: "Arqueiro" },
  { type: "mage", label: "Mago" },
  { type: "dragon", label: "Dragão" },
  { type: "orc", label: "Orc" },
  { type: "rogue", label: "Ladino" },
  { type: "smith", label: "Ferreiro" },
  { type: "golem", label: "Golem" },
  { type: "shield", label: "Escudo LM" },
];

export default function MedievalAvatar({ type, size = 40, className, glow = false, name }: AvatarProps) {
  const initials = initialsOf(name);
  const [imgError, setImgError] = useState(false);
  const src = AVATAR_IMAGES[type] ?? AVATAR_IMAGES.shield;
  const imgRef = useRef<HTMLImageElement>(null);

  // Se a imagem falhou ANTES da hidratação, o onError não dispara e o avatar
  // ficava vazio. Confere o estado real do <img> ao montar / trocar de tipo.
  useEffect(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth === 0) setImgError(true);
  }, [src]);

  return (
    <div
      className={`relative rounded-xl overflow-hidden flex items-center justify-center transition-all bg-muted ${className ?? ""}`}
      style={{ width: size, height: size }}
    >
      {!imgError ? (
        <img
          ref={imgRef}
          src={src}
          alt={type}
          width={size}
          height={size}
          className="w-full h-full object-cover"
          onError={() => setImgError(true)}
          draggable={false}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-brand/15 text-brand font-semibold">
          {initials ? (
            <span style={{ fontSize: size * 0.36, lineHeight: 1 }}>{initials}</span>
          ) : type === "shield" ? (
            <span style={{ fontSize: size * 0.32, lineHeight: 1 }}>LM</span>
          ) : (
            <User size={Math.round(size * 0.45)} aria-hidden />
          )}
        </div>
      )}

      {/* Subtle border */}
      <div className="absolute inset-0 rounded-xl border border-border pointer-events-none" />
    </div>
  );
}

// ─── Avatar Storage ────────────────────────────────────────
const AVATAR_STORAGE_KEY = "lone-os-avatars";

export function getUserAvatar(userId: string): AvatarType {
  try {
    const stored = JSON.parse(localStorage.getItem(AVATAR_STORAGE_KEY) ?? "{}");
    return stored[userId] ?? "shield";
  } catch { return "shield"; }
}

export function setUserAvatar(userId: string, avatar: AvatarType) {
  try {
    const stored = JSON.parse(localStorage.getItem(AVATAR_STORAGE_KEY) ?? "{}");
    stored[userId] = avatar;
    localStorage.setItem(AVATAR_STORAGE_KEY, JSON.stringify(stored));
  } catch {}
}

// ─── Small inline avatar for lists/kanban ──────────────────
export function AvatarBadge({ userId, size = 28, name }: { userId: string; size?: number; name?: string }) {
  const type = getUserAvatar(userId);
  return <MedievalAvatar type={type} size={size} glow name={name} />;
}
