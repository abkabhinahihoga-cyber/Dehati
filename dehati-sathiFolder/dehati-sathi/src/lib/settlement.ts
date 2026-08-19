import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

export const SETTLEMENT_TAX_RATE = 0.04;

export function roundSettlementMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateSettlementAmounts(unsettledGross: number, legacyPaid: number) {
  if (
    !Number.isFinite(unsettledGross) ||
    unsettledGross < 0 ||
    !Number.isFinite(legacyPaid) ||
    legacyPaid < 0
  ) {
    throw new Error("Invalid settlement totals");
  }

  const grossAmount = roundSettlementMoney(Math.max(0, unsettledGross - legacyPaid));
  const taxAmount = roundSettlementMoney(grossAmount * SETTLEMENT_TAX_RATE);
  const netAmount = roundSettlementMoney(grossAmount - taxAmount);
  return { grossAmount, taxAmount, netAmount };
}

export function calculateLegacyPaid(
  payoutHistory: Array<{ amount?: unknown; settlementId?: unknown }> | undefined,
): number {
  return roundSettlementMoney(
    (payoutHistory ?? []).reduce((total, payout) => {
      if (payout.settlementId || typeof payout.amount !== "number" || !Number.isFinite(payout.amount)) {
        return total;
      }
      return total + Math.max(0, payout.amount);
    }, 0),
  );
}

export function generateSettlementCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

function validateSecret(secret: string | undefined): asserts secret is string {
  if (!secret || secret.length < 32) {
    throw new Error("SETTLEMENT_OTP_SECRET must contain at least 32 characters");
  }
}

export function hashSettlementCode(
  settlementId: string,
  code: string,
  secret: string | undefined,
): string {
  validateSecret(secret);
  return createHmac("sha256", secret)
    .update(`${settlementId}:${code}`)
    .digest("base64url");
}

export function verifySettlementCode(
  settlementId: string,
  code: unknown,
  expectedHash: string,
  secret: string | undefined,
): boolean {
  try {
    if (typeof code !== "string" || !/^\d{6}$/.test(code)) return false;
    const calculated = Buffer.from(hashSettlementCode(settlementId, code, secret), "utf8");
    const expected = Buffer.from(expectedHash, "utf8");
    return calculated.length === expected.length && timingSafeEqual(calculated, expected);
  } catch {
    return false;
  }
}
