import { createHmac, timingSafeEqual } from "node:crypto";

const TOKEN_VERSION = 1;

function isSafeRoom(room) {
  return (
    typeof room === "string" &&
    (/^(?:chat|tracking|user|order):[a-f\d]{24}$/.test(room) ||
      /^role:(?:deliveryBoy|hub|admin)$/.test(room))
  );
}

function signature(payload, secret) {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function verifySocketToken(token, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  try {
    if (!secret || secret.length < 32 || typeof token !== "string" || token.length > 4096) {
      return null;
    }

    const parts = token.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

    const expected = Buffer.from(signature(parts[0], secret), "utf8");
    const received = Buffer.from(parts[1], "utf8");
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
      return null;
    }

    const claims = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (
      claims.version !== TOKEN_VERSION ||
      typeof claims.sub !== "string" ||
      !/^[a-f\d]{24}$/.test(claims.sub) ||
      typeof claims.role !== "string" ||
      !Array.isArray(claims.rooms) ||
      claims.rooms.length > 25 ||
      !claims.rooms.every(isSafeRoom) ||
      typeof claims.issuedAt !== "number" ||
      typeof claims.expiresAt !== "number" ||
      claims.issuedAt > nowSeconds + 30 ||
      claims.expiresAt <= nowSeconds ||
      claims.expiresAt - claims.issuedAt > 15 * 60 ||
      typeof claims.tokenId !== "string"
    ) {
      return null;
    }

    return claims;
  } catch {
    return null;
  }
}
