import {
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

const TOKEN_VERSION = 1;
const DEFAULT_TTL_SECONDS = 5 * 60;

export interface SocketClaims {
  version: number;
  sub: string;
  role: string;
  rooms: string[];
  issuedAt: number;
  expiresAt: number;
  tokenId: string;
}

function encode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function signature(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function validateSecret(secret: string | undefined): asserts secret is string {
  if (!secret || secret.length < 32) {
    throw new Error("SOCKET_AUTH_SECRET must contain at least 32 characters");
  }
}

function isSafeRoom(room: unknown): room is string {
  return (
    typeof room === "string" &&
    (/^(?:chat|tracking|user|order):[a-f\d]{24}$/.test(room) ||
      /^role:(?:deliveryBoy|hub|admin)$/.test(room))
  );
}

export function issueSocketToken(
  input: Pick<SocketClaims, "sub" | "role" | "rooms">,
  secret: string | undefined,
  ttlSeconds = DEFAULT_TTL_SECONDS,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  validateSecret(secret);

  if (!/^[a-f\d]{24}$/.test(input.sub)) {
    throw new Error("Invalid socket subject");
  }

  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 30 || ttlSeconds > 15 * 60) {
    throw new Error("Invalid socket token lifetime");
  }

  const rooms = Array.from(new Set(input.rooms));
  if (rooms.length > 25 || !rooms.every(isSafeRoom)) {
    throw new Error("Invalid socket room claim");
  }

  const claims: SocketClaims = {
    version: TOKEN_VERSION,
    sub: input.sub,
    role: input.role,
    rooms,
    issuedAt: nowSeconds,
    expiresAt: nowSeconds + ttlSeconds,
    tokenId: randomUUID(),
  };
  const payload = encode(JSON.stringify(claims));
  return `${payload}.${signature(payload, secret)}`;
}

export function verifySocketToken(
  token: unknown,
  secret: string | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
): SocketClaims | null {
  try {
    validateSecret(secret);
    if (typeof token !== "string" || token.length > 4096) return null;

    const parts = token.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

    const expected = Buffer.from(signature(parts[0], secret), "utf8");
    const received = Buffer.from(parts[1], "utf8");
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
      return null;
    }

    const claims = JSON.parse(
      Buffer.from(parts[0], "base64url").toString("utf8"),
    ) as Partial<SocketClaims>;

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

    return claims as SocketClaims;
  } catch {
    return null;
  }
}
