import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeDeliveryType,
  normalizeCoordinates,
  normalizeIdempotencyKey,
  normalizeOrderAddress,
  normalizeOrderItems,
  normalizeWalletDiscount,
  OrderValidationError,
} from "../src/lib/order-validation.ts";

test("order items reject zero, negative, excessive, and over-precise quantities", () => {
  for (const quantity of [0, -1, 10_001, 1.2345, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => normalizeOrderItems([{ product: "product-123456789", quantity }]), OrderValidationError);
  }
});

test("order items combine duplicate product rows", () => {
  assert.deepEqual(
    normalizeOrderItems([
      { product: "product-123456789", quantity: 1.25 },
      { product: "product-123456789", quantity: 2.5 },
    ]),
    [{ productId: "product-123456789", quantity: 3.75 }],
  );
});

test("order items discard client-controlled commercial fields", () => {
  assert.deepEqual(
    normalizeOrderItems([
      {
        product: "product-123456789",
        quantity: 2,
        price: 0.01,
        seller: "attacker",
        name: "Forged product",
      },
    ]),
    [{ productId: "product-123456789", quantity: 2 }],
  );
});

test("delivery type accepts only supported workflows", () => {
  assert.equal(normalizeDeliveryType("hub-pickup"), "hub-pickup");
  assert.throws(() => normalizeDeliveryType("teleport"), OrderValidationError);
});

test("address normalization strips untrusted fields and validates coordinates", () => {
  const normalized = normalizeOrderAddress(
    {
      fullName: "  Village Buyer  ",
      mobile: "+91 98765 43210",
      fullAddress: "  Mariahu, Jaunpur  ",
      latitude: 25.6,
      longitude: 82.6,
      injectedRole: "admin",
    },
    "home-delivery",
  );

  assert.deepEqual(normalized, {
    fullName: "Village Buyer",
    mobile: "919876543210",
    fullAddress: "Mariahu, Jaunpur",
    village: undefined,
    district: undefined,
    state: undefined,
    pincode: undefined,
    latitude: 25.6,
    longitude: 82.6,
  });
  assert.throws(
    () => normalizeOrderAddress({ ...normalized, latitude: 100 }, "home-delivery"),
    OrderValidationError,
  );
});

test("preview coordinates reject missing and out-of-range locations", () => {
  assert.deepEqual(normalizeCoordinates({ latitude: "25.6", longitude: 82.6 }), {
    latitude: 25.6,
    longitude: 82.6,
  });
  assert.throws(() => normalizeCoordinates({ latitude: 25.6 }), OrderValidationError);
  assert.throws(() => normalizeCoordinates({ latitude: 25.6, longitude: 181 }), OrderValidationError);
});

test("wallet discount and retry key fail closed", () => {
  assert.equal(normalizeWalletDiscount(5), 5);
  assert.throws(() => normalizeWalletDiscount(5.01), OrderValidationError);
  assert.equal(normalizeIdempotencyKey("retry_key_123456789"), "retry_key_123456789");
  assert.throws(() => normalizeIdempotencyKey("short"), OrderValidationError);
});
