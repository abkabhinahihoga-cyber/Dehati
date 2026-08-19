import type { ClientSession } from "mongoose";

import { MongoPlatformSettingsRepository } from "./mongodb-repository";
import type { PlatformSettingsRepository } from "./repository";
import { SupabasePlatformSettingsRepository } from "./supabase-repository";
import { normalizePlatformSettings, type PlatformSettings } from "./types";

export type SettingsProvider = "mongodb" | "supabase";

export function configuredSettingsProvider(): SettingsProvider {
  const provider = process.env.DATA_SETTINGS_PROVIDER?.trim().toLowerCase() || "mongodb";
  if (provider !== "mongodb" && provider !== "supabase") {
    throw new Error(`Unsupported DATA_SETTINGS_PROVIDER: ${provider}`);
  }
  return provider;
}

export function createPlatformSettingsRepository(options?: {
  mongoSession?: ClientSession;
  provider?: SettingsProvider;
}): PlatformSettingsRepository {
  const provider = options?.provider ?? configuredSettingsProvider();
  if (provider === "supabase") return new SupabasePlatformSettingsRepository();
  return new MongoPlatformSettingsRepository(options?.mongoSession);
}

export async function getPlatformSettings(options?: {
  mongoSession?: ClientSession;
}): Promise<PlatformSettings> {
  return createPlatformSettingsRepository(options).get();
}

export async function savePlatformSettings(value: unknown): Promise<PlatformSettings> {
  const normalized = normalizePlatformSettings(value);
  return createPlatformSettingsRepository().save(normalized);
}
