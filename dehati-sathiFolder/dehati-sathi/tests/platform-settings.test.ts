import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_PLATFORM_SETTINGS,
  normalizePlatformSettings,
  PlatformSettingsValidationError,
  toOrderFeeSettings,
} from "../src/modules/platform/settings/types.ts";
import {
  mismatchedPlatformSettingFields,
  normalizeMongoPlatformSettings,
} from "../src/modules/platform/settings/migration.ts";

test("platform settings discard unknown client-controlled fields", () => {
  const normalized = normalizePlatformSettings({
    ...DEFAULT_PLATFORM_SETTINGS,
    _id: "attacker-controlled",
    role: "admin",
    serviceRoleKey: "must-not-survive",
  });

  assert.deepEqual(normalized, DEFAULT_PLATFORM_SETTINGS);
  assert.equal("role" in normalized, false);
  assert.equal("serviceRoleKey" in normalized, false);
});

test("platform settings reject invalid financial and coverage values", () => {
  for (const settings of [
    { ...DEFAULT_PLATFORM_SETTINGS, gstPercentage: 101 },
    { ...DEFAULT_PLATFORM_SETTINGS, baseDeliveryFee: -1 },
    { ...DEFAULT_PLATFORM_SETTINGS, hubCoverageRadiusKm: 0 },
    { ...DEFAULT_PLATFORM_SETTINGS, autoApproveSellers: "yes" },
    {
      ...DEFAULT_PLATFORM_SETTINGS,
      platformFeeTiers: [
        { minAmount: 0, maxAmount: 100, fee: 5 },
        { minAmount: 50, maxAmount: 200, fee: 5 },
      ],
    },
  ]) {
    assert.throws(() => normalizePlatformSettings(settings), PlatformSettingsValidationError);
  }
});

test("order fee consumers receive only the required settings", () => {
  assert.deepEqual(toOrderFeeSettings(DEFAULT_PLATFORM_SETTINGS), {
    platformFeeTiers: DEFAULT_PLATFORM_SETTINGS.platformFeeTiers,
    gstPercentage: 5,
    baseDeliveryFee: 5,
    deliveryFeePerKm: 2,
    hubCoverageRadiusKm: 3.5,
  });
});

test("Mongo settings backfill fills missing legacy fields and drops metadata", () => {
  const normalized = normalizeMongoPlatformSettings({
    ...DEFAULT_PLATFORM_SETTINGS,
    gstPercentage: undefined,
    autoApproveSellers: true,
    _id: "mongo-id",
    role: "admin",
  });

  assert.equal(normalized.gstPercentage, DEFAULT_PLATFORM_SETTINGS.gstPercentage);
  assert.equal(normalized.autoApproveSellers, true);
  assert.equal("_id" in normalized, false);
  assert.equal("role" in normalized, false);
});

test("settings reconciliation reports only fields that differ", () => {
  const target = {
    ...DEFAULT_PLATFORM_SETTINGS,
    gstPercentage: 18,
    autoApproveSellers: true,
  };

  assert.deepEqual(
    mismatchedPlatformSettingFields(DEFAULT_PLATFORM_SETTINGS, target),
    ["gstPercentage", "autoApproveSellers"],
  );
  assert.deepEqual(
    mismatchedPlatformSettingFields(DEFAULT_PLATFORM_SETTINGS, DEFAULT_PLATFORM_SETTINGS),
    [],
  );
});
