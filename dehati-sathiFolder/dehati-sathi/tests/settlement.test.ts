import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateLegacyPaid,
  calculateSettlementAmounts,
  hashSettlementCode,
  verifySettlementCode,
} from "../src/lib/settlement.ts";

const secret = "settlement-test-secret-that-has-32-characters";
const settlementId = "64b7f0c2a12e3f456789abcd";

test("settlement amounts are calculated on the server with currency rounding", () => {
  assert.deepEqual(calculateSettlementAmounts(1_000, 100), {
    grossAmount: 900,
    taxAmount: 36,
    netAmount: 864,
  });
  assert.deepEqual(calculateSettlementAmounts(50, 100), {
    grossAmount: 0,
    taxAmount: 0,
    netAmount: 0,
  });
  assert.throws(() => calculateSettlementAmounts(-1, 0), /Invalid settlement totals/);
});

test("legacy payout offsets exclude auditable new settlements", () => {
  assert.equal(calculateLegacyPaid([
    { amount: 100 },
    { amount: 50, settlementId: "new-settlement" },
    { amount: -10 },
    { amount: Number.NaN },
  ]), 100);
});

test("settlement codes are HMAC protected and format constrained", () => {
  const hash = hashSettlementCode(settlementId, "123456", secret);
  assert.equal(verifySettlementCode(settlementId, "123456", hash, secret), true);
  assert.equal(verifySettlementCode(settlementId, "123457", hash, secret), false);
  assert.equal(verifySettlementCode(settlementId, "12345", hash, secret), false);
  assert.equal(verifySettlementCode(settlementId, "123456", hash, "wrong-secret-that-is-still-long-enough"), false);
  assert.throws(() => hashSettlementCode(settlementId, "123456", "short"), /at least 32 characters/);
});
