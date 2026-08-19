import assert from "node:assert/strict";
import test from "node:test";

import {
  issueSocketToken,
  verifySocketToken,
} from "../src/lib/socket-auth.ts";
import { verifySocketToken as verifySocketServerToken } from "../../socketServer/socketAuth.js";

const secret = "socket-test-secret-that-is-at-least-32-chars";
const userId = "64b7f0c2a12e3f456789abcd";

test("socket tokens round-trip across the app and socket server", () => {
  const token = issueSocketToken(
    {
      sub: userId,
      role: "user",
      rooms: [`user:${userId}`, "chat:64b7f0c2a12e3f456789abce"],
    },
    secret,
    300,
    1_000,
  );

  const appClaims = verifySocketToken(token, secret, 1_001);
  const serverClaims = verifySocketServerToken(token, secret, 1_001);
  assert.equal(appClaims?.sub, userId);
  assert.deepEqual(serverClaims?.rooms, appClaims?.rooms);
});

test("socket tokens fail closed when missing, tampered with, or expired", () => {
  assert.throws(
    () => issueSocketToken({ sub: userId, role: "user", rooms: [] }, "short"),
    /at least 32 characters/,
  );

  const token = issueSocketToken(
    { sub: userId, role: "user", rooms: [`user:${userId}`] },
    secret,
    30,
    1_000,
  );
  assert.equal(verifySocketToken(`${token}tampered`, secret, 1_001), null);
  assert.equal(verifySocketToken(token, secret, 1_030), null);
  assert.equal(verifySocketServerToken(token, "wrong-secret-that-is-still-over-32-characters", 1_001), null);
});

test("socket tokens reject arbitrary room claims", () => {
  assert.throws(
    () => issueSocketToken({ sub: userId, role: "user", rooms: ["delivery-boys"] }, secret),
    /Invalid socket room claim/,
  );
  assert.throws(
    () => issueSocketToken({ sub: userId, role: "user", rooms: ["chat:anything"] }, secret),
    /Invalid socket room claim/,
  );
});
