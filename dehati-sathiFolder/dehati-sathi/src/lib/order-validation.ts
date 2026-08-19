export const DELIVERY_TYPES = ["home-delivery", "hub-pickup", "farm-pickup"] as const;
export type DeliveryType = (typeof DELIVERY_TYPES)[number];

export type NormalizedCartItem = {
  productId: string;
  quantity: number;
};

export type NormalizedOrderAddress = {
  fullName: string;
  mobile: string;
  fullAddress: string;
  village?: string;
  district?: string;
  state?: string;
  pincode?: string;
  latitude: number;
  longitude: number;
  isPickup?: boolean;
  pickupType?: DeliveryType;
};

export type NormalizedCoordinates = {
  latitude: number;
  longitude: number;
};

export class OrderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrderValidationError";
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new OrderValidationError("Invalid request body.");
  }
  return value as Record<string, unknown>;
}

function requiredString(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string") {
    throw new OrderValidationError(`${label} is required.`);
  }
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) {
    throw new OrderValidationError(`${label} is invalid.`);
  }
  return normalized;
}

function optionalString(value: unknown, maxLength: number): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new OrderValidationError("Invalid address field.");
  const normalized = value.trim();
  if (normalized.length > maxLength) throw new OrderValidationError("Address field is too long.");
  return normalized || undefined;
}

function coordinate(value: unknown, label: string, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new OrderValidationError(`${label} is invalid.`);
  }
  return parsed;
}

export function normalizeDeliveryType(value: unknown): DeliveryType {
  if (typeof value !== "string" || !DELIVERY_TYPES.includes(value as DeliveryType)) {
    throw new OrderValidationError("Invalid delivery type.");
  }
  return value as DeliveryType;
}

export function normalizeOrderItems(value: unknown): NormalizedCartItem[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 50) {
    throw new OrderValidationError("Cart must contain between 1 and 50 products.");
  }

  const quantities = new Map<string, number>();
  for (const rawItem of value) {
    const item = asRecord(rawItem);
    const productId = requiredString(item.product, "Product", 64);
    const rawQuantity = typeof item.quantity === "number" ? item.quantity : Number(item.quantity);
    const quantity = Math.round(rawQuantity * 1000) / 1000;

    if (
      !Number.isFinite(rawQuantity) ||
      rawQuantity <= 0 ||
      rawQuantity > 10_000 ||
      Math.abs(rawQuantity - quantity) > 1e-9
    ) {
      throw new OrderValidationError("Every quantity must be positive and use at most three decimal places.");
    }

    const combined = Math.round(((quantities.get(productId) ?? 0) + quantity) * 1000) / 1000;
    if (combined > 10_000) {
      throw new OrderValidationError("Product quantity exceeds the allowed limit.");
    }
    quantities.set(productId, combined);
  }

  return Array.from(quantities, ([productId, quantity]) => ({ productId, quantity }));
}

export function normalizeOrderAddress(value: unknown, deliveryType: DeliveryType): NormalizedOrderAddress {
  const address = asRecord(value);
  const mobile = requiredString(address.mobile, "Mobile number", 20).replace(/\D/g, "");
  if (mobile.length < 10 || mobile.length > 15) {
    throw new OrderValidationError("Mobile number is invalid.");
  }

  const coordinates = normalizeCoordinates(address);
  const normalized: NormalizedOrderAddress = {
    fullName: requiredString(address.fullName, "Full name", 100),
    mobile,
    fullAddress: requiredString(address.fullAddress, "Full address", 500),
    village: optionalString(address.village, 120),
    district: optionalString(address.district, 120),
    state: optionalString(address.state, 120),
    pincode: optionalString(address.pincode, 12),
    ...coordinates,
  };

  if (deliveryType !== "home-delivery") {
    normalized.isPickup = true;
    normalized.pickupType = deliveryType;
  }

  return normalized;
}

export function normalizeCoordinates(value: unknown): NormalizedCoordinates {
  const location = asRecord(value);
  return {
    latitude: coordinate(location.latitude, "Latitude", -90, 90),
    longitude: coordinate(location.longitude, "Longitude", -180, 180),
  };
}

export function normalizeWalletDiscount(value: unknown): number {
  if (value === undefined || value === null || value === "") return 0;
  const parsed = typeof value === "number" ? value : Number(value);
  const normalized = Math.round(parsed * 100) / 100;
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 5 || Math.abs(parsed - normalized) > 1e-9) {
    throw new OrderValidationError("Wallet discount must be between ₹0 and ₹5.");
  }
  return normalized;
}

export function normalizeIdempotencyKey(value: string | null): string {
  if (!value || !/^[A-Za-z0-9_-]{16,128}$/.test(value)) {
    throw new OrderValidationError("A valid Idempotency-Key header is required.");
  }
  return value;
}
