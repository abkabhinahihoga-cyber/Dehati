import "server-only";

import type { PlatformSettingsRepository } from "./repository";
import {
  DEFAULT_PLATFORM_SETTINGS,
  normalizePlatformSettings,
  type PlatformSettings,
} from "./types";

type SupabaseSettingsRow = {
  value: unknown;
};

function supabaseConfiguration(): { restUrl: string; serviceRoleKey: string } {
  const baseUrl = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!baseUrl || !serviceRoleKey) {
    throw new Error(
      "Supabase settings provider requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    );
  }

  return { restUrl: `${baseUrl}/rest/v1`, serviceRoleKey };
}

function headers(serviceRoleKey: string, prefer?: string): HeadersInit {
  return {
    apikey: serviceRoleKey,
    authorization: `Bearer ${serviceRoleKey}`,
    "content-type": "application/json",
    ...(prefer ? { prefer } : {}),
  };
}

async function responseError(response: Response): Promise<Error> {
  const details = await response.text();
  return new Error(`Supabase settings request failed (${response.status}): ${details.slice(0, 500)}`);
}

/**
 * Transitional server-only adapter for the first, single-row migration slice.
 * Transactional modules will use Drizzle/Postgres.js rather than the REST API.
 */
export class SupabasePlatformSettingsRepository implements PlatformSettingsRepository {
  async get(): Promise<PlatformSettings> {
    const { restUrl, serviceRoleKey } = supabaseConfiguration();
    const response = await fetch(
      `${restUrl}/platform_settings?key=eq.order_fees&select=value&limit=1`,
      { headers: headers(serviceRoleKey), cache: "no-store" },
    );
    if (!response.ok) throw await responseError(response);

    const rows = (await response.json()) as SupabaseSettingsRow[];
    if (rows.length === 0) return DEFAULT_PLATFORM_SETTINGS;
    return normalizePlatformSettings(rows[0].value);
  }

  async save(settings: PlatformSettings): Promise<PlatformSettings> {
    const normalized = normalizePlatformSettings(settings);
    const { restUrl, serviceRoleKey } = supabaseConfiguration();
    const response = await fetch(`${restUrl}/platform_settings?on_conflict=key`, {
      method: "POST",
      headers: headers(serviceRoleKey, "resolution=merge-duplicates,return=representation"),
      body: JSON.stringify([{ key: "order_fees", value: normalized }]),
      cache: "no-store",
    });
    if (!response.ok) throw await responseError(response);

    const rows = (await response.json()) as SupabaseSettingsRow[];
    if (rows.length !== 1) throw new Error("Supabase did not return saved platform settings.");
    return normalizePlatformSettings(rows[0].value);
  }
}
