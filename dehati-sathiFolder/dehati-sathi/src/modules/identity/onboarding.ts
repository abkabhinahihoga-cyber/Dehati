import { normalizeIndianMobile } from "../../lib/phone.ts";

export type OnboardingProfileInput = {
  language?: "en" | "hi";
  mobile?: string;
  otpSessionToken?: string;
  location?: {
    lat: number;
    lng: number;
  };
  address?: string;
};

export class OnboardingValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OnboardingValidationError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteCoordinate(
  value: unknown,
  field: "latitude" | "longitude",
  minimum: number,
  maximum: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new OnboardingValidationError(`Invalid ${field}.`);
  }
  return value;
}

/**
 * Keeps the onboarding API input small and explicit. Unknown client-controlled
 * properties are discarded rather than being passed into a database update.
 */
export function normalizeOnboardingProfileInput(value: unknown): OnboardingProfileInput {
  if (!isRecord(value)) {
    throw new OnboardingValidationError("Invalid profile request.");
  }

  const normalized: OnboardingProfileInput = {};

  if (value.language !== undefined) {
    if (value.language !== "en" && value.language !== "hi") {
      throw new OnboardingValidationError("Invalid language.");
    }
    normalized.language = value.language;
  }

  if (value.mobile !== undefined) {
    try {
      normalized.mobile = normalizeIndianMobile(String(value.mobile)).mobile;
    } catch (error: unknown) {
      throw new OnboardingValidationError(
        error instanceof Error ? error.message : "Invalid mobile number.",
      );
    }
  }

  if (value.otpSessionToken !== undefined) {
    if (
      typeof value.otpSessionToken !== "string" ||
      !/^[a-f\d]{64}$/.test(value.otpSessionToken)
    ) {
      throw new OnboardingValidationError("Invalid mobile verification token.");
    }
    normalized.otpSessionToken = value.otpSessionToken;
  }

  if (value.location !== undefined) {
    if (!isRecord(value.location)) {
      throw new OnboardingValidationError("Invalid location.");
    }
    normalized.location = {
      lat: finiteCoordinate(value.location.lat, "latitude", -90, 90),
      lng: finiteCoordinate(value.location.lng, "longitude", -180, 180),
    };
  }

  if (value.address !== undefined) {
    if (typeof value.address !== "string") {
      throw new OnboardingValidationError("Invalid address.");
    }
    const address = value.address.trim();
    if (address.length === 0 || address.length > 500) {
      throw new OnboardingValidationError("Address must contain between 1 and 500 characters.");
    }
    normalized.address = address;
  }

  if (Object.keys(normalized).length === 0) {
    throw new OnboardingValidationError("No profile fields were supplied.");
  }

  return normalized;
}
