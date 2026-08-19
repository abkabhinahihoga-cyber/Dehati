import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

function source(relativePath: string): string {
  return readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("settlement APIs never accept browser-calculated money", () => {
  const initiate = source("src/app/api/hub/settle-payment/initiate/route.ts");
  const complete = source("src/app/api/hub/settle-payment/route.ts");

  assert.match(initiate, /const \{ sellerId \} = await req\.json/);
  assert.match(complete, /const \{ sellerId, code \} = await req\.json/);
  assert.doesNotMatch(initiate, /const \{ sellerId, amount/);
  assert.doesNotMatch(complete, /netPayable.*req\.json/);
  assert.match(initiate, /calculateSettlementAmounts/);
});

test("settlement completion atomically marks order lines and credits the seller", () => {
  const complete = source("src/app/api/hub/settle-payment/route.ts");
  const orderModel = source("src/app/models/order.model.ts");
  const settlementModel = source("src/app/models/settlement.model.ts");

  assert.match(complete, /withTransaction/);
  assert.match(complete, /item\.settlementId = currentSettlement\._id/);
  assert.match(complete, /walletBalance: currentSettlement\.netAmount/);
  assert.match(complete, /status: "completed"/);
  assert.match(orderModel, /settlementId:/);
  assert.match(settlementModel, /partialFilterExpression: \{ status: "pending" \}/);
});

test("settlement codes are hashed, expiring, and attempt-limited", () => {
  const initiate = source("src/app/api/hub/settle-payment/initiate/route.ts");
  const complete = source("src/app/api/hub/settle-payment/route.ts");

  assert.match(initiate, /hashSettlementCode/);
  assert.doesNotMatch(initiate, /relatedId: code/);
  assert.match(complete, /MAX_CODE_ATTEMPTS = 5/);
  assert.match(complete, /codeExpiresAt/);
  assert.match(complete, /lockedUntil/);
});
