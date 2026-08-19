import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

function source(relativePath: string): string {
  return readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("offline sync derives ownership from the authenticated session", () => {
  const syncRoute = source("src/app/api/sync/route.ts");

  assert.match(syncRoute, /await auth\(\)/);
  assert.match(syncRoute, /const userId = authSession\.user\.id/);
  assert.doesNotMatch(syncRoute, /searchParams\.get\(["']userId["']\)/);
  assert.match(syncRoute, /Order\.find\(\{ user: userId,/);
});

test("single-order reads remain scoped to the authenticated buyer", () => {
  const orderRoute = source("src/app/api/user/order/[id]/route.ts");

  assert.match(orderRoute, /user: session\.user\.id/);
});
