import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  normalizeOnboardingProfileInput,
  OnboardingValidationError,
} from "../src/modules/identity/onboarding.ts";

const completeProfileRoute = readFileSync(
  new URL("../src/app/api/user/complete-profile/route.ts", import.meta.url),
  "utf8",
);
const otpSendRoute = readFileSync(
  new URL("../src/app/api/auth/otp/send/route.ts", import.meta.url),
  "utf8",
);
const welcomePage = readFileSync(
  new URL("../src/app/[locale]/welcome/page.tsx", import.meta.url),
  "utf8",
);

test("onboarding accepts only normalized, bounded profile fields", () => {
  assert.deepEqual(
    normalizeOnboardingProfileInput({
      language: "hi",
      mobile: "+91 98765 43210",
      otpSessionToken: "a".repeat(64),
      location: { lat: 0, lng: 0 },
      address: "  Village road  ",
      role: "admin",
      walletBalance: 1_000_000,
    }),
    {
      language: "hi",
      mobile: "9876543210",
      otpSessionToken: "a".repeat(64),
      location: { lat: 0, lng: 0 },
      address: "Village road",
    },
  );

  for (const input of [
    {},
    { language: "admin" },
    { mobile: "123" },
    { otpSessionToken: "not-a-token" },
    { location: { lat: 91, lng: 0 } },
    { address: "" },
  ]) {
    assert.throws(
      () => normalizeOnboardingProfileInput(input),
      OnboardingValidationError,
    );
  }
});

test("new Google users must prove phone ownership before profile completion", () => {
  assert.match(completeProfileRoute, /consumeOtpSessionToken/);
  assert.match(completeProfileRoute, /MOBILE_VERIFICATION_REQUIRED/);
  assert.match(completeProfileRoute, /INVALID_MOBILE_VERIFICATION/);
  assert.match(completeProfileRoute, /ONBOARDING_LOCATION_REQUIRED/);
  assert.match(completeProfileRoute, /MOBILE_REQUIRED/);
  assert.match(completeProfileRoute, /MOBILE_CHANGE_NOT_SUPPORTED/);
  assert.match(completeProfileRoute, /_id:\s*\{\s*\$ne:\s*session\.user\.id\s*\}/);
  assert.match(completeProfileRoute, /MOBILE_ALREADY_REGISTERED/);
  assert.doesNotMatch(completeProfileRoute, /user:\s*updatedUser/);
});

test("onboarding OTP is authenticated and wired through the client", () => {
  assert.match(otpSendRoute, /purpose === "onboarding"/);
  assert.match(otpSendRoute, /const session = await auth\(\)/);
  assert.match(otpSendRoute, /MOBILE_ALREADY_REGISTERED/);
  assert.match(welcomePage, /purpose:\s*'onboarding'/);
  assert.match(welcomePage, /\/api\/auth\/otp\/verify/);
  assert.match(welcomePage, /otpSessionToken:\s*mobileOtpSessionToken/);
});
