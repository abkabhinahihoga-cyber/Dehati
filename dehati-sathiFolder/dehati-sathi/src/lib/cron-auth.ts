import crypto from "crypto";

export function isValidCronAuthorization(
  authorization: string | null,
  secret = process.env.CRON_SECRET,
): boolean {
  if (!authorization || !secret) return false;

  const supplied = Buffer.from(authorization);
  const expected = Buffer.from(`Bearer ${secret}`);

  return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}
