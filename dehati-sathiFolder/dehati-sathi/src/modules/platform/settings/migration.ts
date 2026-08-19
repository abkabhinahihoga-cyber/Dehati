import { isDeepStrictEqual } from "node:util";

import {
  DEFAULT_PLATFORM_SETTINGS,
  normalizePlatformSettings,
  type PlatformSettings,
} from "./types.ts";

const PLATFORM_SETTING_FIELDS = Object.freeze([
  "platformFeeTiers",
  "platformFeeWholesale",
  "platformFeeRetail",
  "gstPercentage",
  "baseDeliveryFee",
  "deliveryFeePerKm",
  "hubCoverageRadiusKm",
  "autoApproveSellers",
] as const satisfies readonly (keyof PlatformSettings)[]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Normalizes an existing MongoDB settings document for the Supabase backfill.
 * Older documents may not contain fields that were added after their creation,
 * so missing values inherit the same defaults as the MongoDB model. Unknown
 * document fields (including _id and Mongoose metadata) are discarded.
 */
export function normalizeMongoPlatformSettings(value: unknown): PlatformSettings {
  if (!isRecord(value)) {
    throw new Error("A MongoDB platform settings document is required.");
  }

  const candidate = Object.fromEntries(
    PLATFORM_SETTING_FIELDS.map((field) => [
      field,
      value[field] ?? DEFAULT_PLATFORM_SETTINGS[field],
    ]),
  );

  return normalizePlatformSettings(candidate);
}

export function mismatchedPlatformSettingFields(
  source: PlatformSettings,
  target: PlatformSettings | null,
): (keyof PlatformSettings)[] {
  if (!target) return [...PLATFORM_SETTING_FIELDS];
  return PLATFORM_SETTING_FIELDS.filter(
    (field) => !isDeepStrictEqual(source[field], target[field]),
  );
}
