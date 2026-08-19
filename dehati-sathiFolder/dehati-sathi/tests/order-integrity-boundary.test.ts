import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

function source(relativePath: string): string {
  return readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("customer and POS order creation remain transactional and retry-safe", () => {
  for (const route of [
    "src/app/api/user/order/route.ts",
    "src/app/api/hub/pos/route.ts",
  ]) {
    const contents = source(route);
    assert.match(contents, /withTransaction/);
    assert.match(contents, /idempotency-key/);
    assert.match(contents, /stock:\s*\{\s*\$gte:/);
    assert.match(contents, /\$inc:\s*\{\s*stock:\s*-/);
  }
});

test("hub POS inventory does not manufacture infinite stock", () => {
  const inventoryRoute = source("src/app/api/hub/pos/inventory/route.ts");
  const posRoute = source("src/app/api/hub/pos/route.ts");

  assert.doesNotMatch(inventoryRoute, /stock:\s*999/);
  assert.doesNotMatch(posRoute, /stock\s*=\s*9999/);
  assert.doesNotMatch(posRoute, /stock:\s*9999/);
});
