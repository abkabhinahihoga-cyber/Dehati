import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeIdentityHubPreflight,
  mapLegacyRole,
} from "../src/modules/identity/preflight.ts";

const managerId = "64a000000000000000000001";
const userId = "64a000000000000000000002";
const hubId = "64b000000000000000000001";

function validFixture(): {
  mongoUsers: unknown[];
  mongoHubs: unknown[];
  supabaseUsers: unknown[];
  supabaseHubs: unknown[];
} {
  return {
    mongoUsers: [
      {
        _id: managerId,
        name: "Hub Manager",
        mobile: "9876543210",
        role: "hub",
        isNewUser: false,
        connectedHub: hubId,
        location: { coordinates: [82.1, 25.4] },
      },
      {
        _id: userId,
        name: "Buyer",
        email: "buyer@example.com",
        role: "user",
        isNewUser: false,
        connectedHub: hubId,
        location: { coordinates: [82.11, 25.41] },
      },
    ],
    mongoHubs: [
      {
        _id: hubId,
        name: "Village Hub",
        managerId,
        location: {
          coordinates: [82.1, 25.4],
          address: "Village market",
        },
        coverageRadius: 3.5,
        isActive: true,
      },
    ],
    supabaseUsers: [],
    supabaseHubs: [],
  };
}

test("legacy roles map to the target enum without broadening privileges", () => {
  assert.equal(mapLegacyRole("deliveryBoy"), "delivery_worker");
  assert.equal(mapLegacyRole("admin"), "admin");
  assert.equal(mapLegacyRole("superadmin"), null);
  assert.equal(mapLegacyRole(undefined), null);
});

test("clean identity and hub data passes the read-only preflight", () => {
  const report = analyzeIdentityHubPreflight(validFixture());

  assert.equal(report.safeToBackfill, true);
  assert.equal(report.blockerTotal, 0);
  assert.equal(report.warningTotal, 0);
  assert.deepEqual(report.counts, {
    mongoUsers: 2,
    mongoHubs: 1,
    supabaseUsers: 0,
    supabaseHubs: 0,
  });
});

test("duplicates, orphans, invalid roles, and unusable hub locations block migration", () => {
  const fixture = validFixture();
  fixture.mongoUsers.push({
    _id: "64a000000000000000000003",
    name: "Duplicate",
    mobile: "+91 98765 43210",
    role: "superadmin",
    isNewUser: true,
    connectedHub: "64b000000000000000000099",
    location: { coordinates: [0, 0] },
  });
  fixture.mongoHubs[0] = {
    ...(fixture.mongoHubs[0] as Record<string, unknown>),
    location: {
      coordinates: [0, 0],
      address: "Village market",
    },
  };

  const report = analyzeIdentityHubPreflight(fixture);

  assert.equal(report.safeToBackfill, false);
  assert.equal(report.blockers.duplicateMobiles, 1);
  assert.equal(report.blockers.invalidRoles, 1);
  assert.equal(report.blockers.orphanHubLinks, 1);
  assert.equal(report.blockers.invalidHubLocations, 1);
  assert.equal(report.warnings.placeholderUserLocations, 1);
});

test("pre-existing Supabase identity collisions are blockers", () => {
  const fixture = validFixture();
  fixture.supabaseUsers.push({
    legacy_mongo_id: "64a000000000000000000099",
    mobile: "9876543210",
    email: null,
    role: "user",
    status: "active",
  });

  const report = analyzeIdentityHubPreflight(fixture);

  assert.equal(report.safeToBackfill, false);
  assert.equal(report.blockers.supabaseUserConflicts, 1);
});

test("hub manager role mismatches block privilege creation", () => {
  const fixture = validFixture();
  fixture.mongoUsers[0] = {
    ...(fixture.mongoUsers[0] as Record<string, unknown>),
    role: "user",
  };

  const report = analyzeIdentityHubPreflight(fixture);

  assert.equal(report.safeToBackfill, false);
  assert.equal(report.blockers.hubManagerRoleMismatches, 1);
});
