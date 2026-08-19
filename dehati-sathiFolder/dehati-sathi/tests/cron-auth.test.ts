import assert from "node:assert/strict";
import test from "node:test";

import { isValidCronAuthorization } from "../src/lib/cron-auth.ts";

test("cron authorization fails closed when the secret is missing", () => {
  assert.equal(isValidCronAuthorization("Bearer anything", undefined), false);
});

test("cron authorization rejects a missing authorization header", () => {
  assert.equal(isValidCronAuthorization(null, "expected-secret"), false);
});

test("cron authorization rejects malformed and incorrect credentials", () => {
  assert.equal(isValidCronAuthorization("expected-secret", "expected-secret"), false);
  assert.equal(isValidCronAuthorization("Bearer wrong-secret", "expected-secret"), false);
});

test("cron authorization accepts only the exact bearer secret", () => {
  assert.equal(isValidCronAuthorization("Bearer expected-secret", "expected-secret"), true);
});
