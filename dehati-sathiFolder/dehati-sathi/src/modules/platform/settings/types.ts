export type PlatformFeeTier = {
  minAmount: number;
  maxAmount: number;
  fee: number;
};

export type OrderFeeSettings = {
  platformFeeTiers: PlatformFeeTier[];
  gstPercentage: number;
  baseDeliveryFee: number;
  deliveryFeePerKm: number;
  hubCoverageRadiusKm: number;
};

export type PlatformSettings = OrderFeeSettings & {
  platformFeeWholesale: number;
  platformFeeRetail: number;
  autoApproveSellers: boolean;
};

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  platformFeeTiers: [
    { minAmount: 0, maxAmount: 50, fee: 8 },
    { minAmount: 50, maxAmount: 100, fee: 6 },
    { minAmount: 100, maxAmount: 300, fee: 5 },
    { minAmount: 300, maxAmount: 500, fee: 8 },
    { minAmount: 500, maxAmount: 999999, fee: 10 },
  ],
  platformFeeWholesale: 5,
  platformFeeRetail: 8,
  gstPercentage: 5,
  baseDeliveryFee: 5,
  deliveryFeePerKm: 2,
  hubCoverageRadiusKm: 3.5,
  autoApproveSellers: false,
};

export class PlatformSettingsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlatformSettingsValidationError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(
  value: unknown,
  field: string,
  minimum: number,
  maximum: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new PlatformSettingsValidationError(
      `${field} must be a finite number between ${minimum} and ${maximum}.`,
    );
  }
  return value;
}

function normalizeFeeTiers(value: unknown): PlatformFeeTier[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 20) {
    throw new PlatformSettingsValidationError("platformFeeTiers must contain between 1 and 20 tiers.");
  }

  let previousMaximum = -1;
  return value.map((tier, index) => {
    if (!isRecord(tier)) {
      throw new PlatformSettingsValidationError(`platformFeeTiers[${index}] must be an object.`);
    }

    const minAmount = finiteNumber(tier.minAmount, `platformFeeTiers[${index}].minAmount`, 0, 10_000_000);
    const maxAmount = finiteNumber(tier.maxAmount, `platformFeeTiers[${index}].maxAmount`, 0, 10_000_000);
    const fee = finiteNumber(tier.fee, `platformFeeTiers[${index}].fee`, 0, 100_000);

    if (maxAmount <= minAmount) {
      throw new PlatformSettingsValidationError(
        `platformFeeTiers[${index}].maxAmount must be greater than minAmount.`,
      );
    }
    if (minAmount < previousMaximum) {
      throw new PlatformSettingsValidationError("platformFeeTiers must be sorted and must not overlap.");
    }
    previousMaximum = maxAmount;

    return { minAmount, maxAmount, fee };
  });
}

/**
 * Converts data from an API request or either database into the single shape used
 * by the application. Unknown keys are deliberately discarded.
 */
export function normalizePlatformSettings(value: unknown): PlatformSettings {
  if (!isRecord(value)) {
    throw new PlatformSettingsValidationError("Settings must be an object.");
  }

  if (typeof value.autoApproveSellers !== "boolean") {
    throw new PlatformSettingsValidationError("autoApproveSellers must be a boolean.");
  }

  return {
    platformFeeTiers: normalizeFeeTiers(value.platformFeeTiers),
    platformFeeWholesale: finiteNumber(value.platformFeeWholesale, "platformFeeWholesale", 0, 100),
    platformFeeRetail: finiteNumber(value.platformFeeRetail, "platformFeeRetail", 0, 100),
    gstPercentage: finiteNumber(value.gstPercentage, "gstPercentage", 0, 100),
    baseDeliveryFee: finiteNumber(value.baseDeliveryFee, "baseDeliveryFee", 0, 100_000),
    deliveryFeePerKm: finiteNumber(value.deliveryFeePerKm, "deliveryFeePerKm", 0, 100_000),
    hubCoverageRadiusKm: finiteNumber(value.hubCoverageRadiusKm, "hubCoverageRadiusKm", 0.1, 100),
    autoApproveSellers: value.autoApproveSellers,
  };
}

export function toOrderFeeSettings(settings: PlatformSettings): OrderFeeSettings {
  return {
    platformFeeTiers: settings.platformFeeTiers,
    gstPercentage: settings.gstPercentage,
    baseDeliveryFee: settings.baseDeliveryFee,
    deliveryFeePerKm: settings.deliveryFeePerKm,
    hubCoverageRadiusKm: settings.hubCoverageRadiusKm,
  };
}
