"use server";

import { supabaseAdmin } from "@/lib/supabase/server";
import { equipeDaAcao } from "@/lib/auth/sessao-da-acao";

export interface MetaHealthData {
  status: "green" | "yellow" | "red";
  token_status: {
    valid: boolean;
    expires_at: string | null;
    days_until_expiry: number | null;
  };
  last_successful_sync: string | null;
  hours_since_sync: number | null;
  snapshots_last_24h: { total: number; success: number; failed: number };
  rate_limit_warnings_last_24h: number;
  checked_at: string;
}

/**
 * Saúde da integração com a Meta (token, último sync). Só para a EQUIPE logada (01/12/2026): antes
 * respondia a qualquer um que chamasse a action. Sem sessão de equipe devolve null.
 */
export async function getMetaHealth(accessToken: string | null): Promise<MetaHealthData | null> {
  if (!(await equipeDaAcao(accessToken))) return null;
  const { data: settings } = await supabaseAdmin
    .from("agency_settings")
    .select("key, value")
    .in("key", ["meta_token", "meta_token_expires_at"]);

  const map = new Map((settings ?? []).map((r: { key: string; value: string }) => [r.key, r.value]));
  const hasToken = !!map.get("meta_token");
  const expiresAtRaw = map.get("meta_token_expires_at");
  const expiresAtMs = expiresAtRaw ? parseInt(expiresAtRaw, 10) : null;
  const daysUntilExpiry = expiresAtMs
    ? Math.floor((expiresAtMs - Date.now()) / 86_400_000)
    : null;

  const since24h = new Date(Date.now() - 86_400_000).toISOString();

  const { data: snapshots } = await supabaseAdmin
    .from("client_report_snapshots")
    .select("id")
    .gte("generated_at", since24h);

  const totalSnaps = snapshots?.length ?? 0;

  const { data: lastSnap } = await supabaseAdmin
    .from("client_report_snapshots")
    .select("generated_at")
    .order("generated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const lastSyncAt = lastSnap?.generated_at ?? null;
  const hoursSinceSync = lastSyncAt
    ? (Date.now() - new Date(lastSyncAt).getTime()) / 3_600_000
    : null;

  const tokenValid = hasToken && (daysUntilExpiry === null || daysUntilExpiry > 0);
  const tokenExpiresSoon = daysUntilExpiry !== null && daysUntilExpiry <= 14;
  // O sync roda 1×/DIA (generate-snapshots, 6h BRT). O limite de 2h dizia "problema detectado"
  // durante ~22 das 24 horas, todo dia, sem haver problema nenhum — alarme que sempre toca é
  // alarme que ninguém escuta. 26h dá folga pra um atraso do cron sem gritar à toa.
  const syncStale = hoursSinceSync !== null && hoursSinceSync > 26;

  let status: "green" | "yellow" | "red";
  if (!tokenValid || syncStale) {
    status = "red";
  } else if (tokenExpiresSoon) {
    status = "yellow";
  } else {
    status = "green";
  }

  return {
    status,
    token_status: {
      valid: tokenValid,
      expires_at: expiresAtMs ? new Date(expiresAtMs).toISOString() : null,
      days_until_expiry: daysUntilExpiry,
    },
    last_successful_sync: lastSyncAt,
    hours_since_sync: hoursSinceSync !== null ? Math.round(hoursSinceSync * 10) / 10 : null,
    snapshots_last_24h: { total: totalSnaps, success: totalSnaps, failed: 0 },
    rate_limit_warnings_last_24h: 0,
    checked_at: new Date().toISOString(),
  };
}
