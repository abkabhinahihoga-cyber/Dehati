import assert from "node:assert/strict";
import test from "node:test";

import {
  prepareIdentityHubMigration,
  resolveHubMembershipRows,
  verifyIdentityHubMigration,
} from "../src/modules/identity/migration.ts";

const managerId = "64a000000000000000000001";
const sellerId = "64a000000000000000000002";
const hubId = "64b000000000000000000001";
const managerUuid = "10000000-0000-4000-8000-000000000001";
const sellerUuid = "10000000-0000-4000-8000-000000000002";
const hubUuid = "20000000-0000-4000-8000-000000000001";

function sourceFixture(): { mongoUsers: unknown[]; mongoHubs: unknown[] } {
  return {
    mongoUsers: [
      {
        _id: managerId,
        name: "Hub Manager",
        mobile: "+91 98765 43210",
        role: "hub",
        language: "hi",
        isBlocked: false,
        isNewUser: false,
        connectedHub: hubId,
        location: {
          coordinates: [82.1, 25.4],
          address: "Manager village",
        },
      },
      {
        _id: sellerId,
        name: "Pending Seller",
        email: "SELLER@example.com",
        role: "seller",
        sellerStatus: "pending",
        isBlocked: false,
        isNewUser: true,
        connectedHub: hubId,
        location: { coordinates: [0, 0] },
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
        autoAssignTime: "17:00",
        isActive: true,
      },
    ],
  };
}

test("identity migration preserves auth mapping and removes placeholder locations", () => {
  const prepared = prepareIdentityHubMigration(sourceFixture());
  const manager = prepared.users.find((user) => user.legacy_mongo_id === managerId);
  const seller = prepared.users.find((user) => user.legacy_mongo_id === sellerId);

  assert.equal(prepared.users.length, 2);
  assert.equal(manager?.auth_subject, managerId);
  assert.equal(manager?.mobile, "9876543210");
  assert.equal(manager?.location, "POINT(82.1 25.4)");
  assert.equal(seller?.email, "seller@example.com");
  assert.equal(seller?.location, null);
  assert.equal(seller?.metadata.profile_complete, false);
  assert.equal(prepared.hubs[0].coverage_radius_m, 3_500);
  assert.equal(prepared.hubs[0].location, "POINT(82.1 25.4)");
});

test("hub manager approval is explicit while pending sellers remain pending", () => {
  const prepared = prepareIdentityHubMigration(sourceFixture());
  const managerMembership = prepared.membershipIntents.find(
    (membership) => membership.userLegacyMongoId === managerId,
  );
  const sellerMembership = prepared.membershipIntents.find(
    (membership) => membership.userLegacyMongoId === sellerId,
  );

  assert.deepEqual(managerMembership, {
    hubLegacyMongoId: hubId,
    userLegacyMongoId: managerId,
    role: "hub",
    status: "approved",
  });
  assert.equal(sellerMembership?.role, "seller");
  assert.equal(sellerMembership?.status, "pending");
});

test("membership UUID resolution records approval only for approved memberships", () => {
  const prepared = prepareIdentityHubMigration(sourceFixture());
  const approvedAt = "2026-08-19T20:00:00.000Z";
  const originalApproval = "2026-08-18T10:00:00.000Z";
  const rows = resolveHubMembershipRows(
    prepared.membershipIntents,
    new Map([
      [managerId, managerUuid],
      [sellerId, sellerUuid],
    ]),
    new Map([[hubId, hubUuid]]),
    approvedAt,
    new Map([[`${hubUuid}:${managerUuid}`, originalApproval]]),
  );

  assert.equal(rows.find((row) => row.user_id === managerUuid)?.approved_at, originalApproval);
  assert.equal(rows.find((row) => row.user_id === sellerUuid)?.approved_at, null);
  assert.throws(
    () => resolveHubMembershipRows(
      prepared.membershipIntents,
      new Map([[managerId, managerUuid]]),
      new Map([[hubId, hubUuid]]),
      approvedAt,
    ),
    /could not resolve UUIDs/,
  );
});

test("post-write verification detects missing and changed target rows", () => {
  const prepared = prepareIdentityHubMigration(sourceFixture());
  const memberships = resolveHubMembershipRows(
    prepared.membershipIntents,
    new Map([
      [managerId, managerUuid],
      [sellerId, sellerUuid],
    ]),
    new Map([[hubId, hubUuid]]),
    "2026-08-19T20:00:00.000Z",
  );
  const actualUsers = prepared.users.map((user) => ({
    id: user.legacy_mongo_id === managerId ? managerUuid : sellerUuid,
    ...user,
    location: user.location ? "0101000020E6100000" : null,
  }));
  const actualHubs = prepared.hubs.map((hub) => ({
    id: hubUuid,
    ...hub,
    location: "0101000020E6100000",
  }));

  const clean = verifyIdentityHubMigration({
    expected: prepared,
    expectedMemberships: memberships,
    actualUsers,
    actualHubs,
    actualMemberships: memberships,
  });
  assert.equal(clean.mismatchTotal, 0);

  const changed = verifyIdentityHubMigration({
    expected: prepared,
    expectedMemberships: memberships,
    actualUsers: actualUsers.slice(0, 1),
    actualHubs: [{ ...actualHubs[0], coverage_radius_m: 999 }],
    actualMemberships: memberships.map((membership, index) =>
      index === 0 ? { ...membership, status: "suspended" } : membership,
    ),
  });
  assert.equal(changed.usersMissing, 1);
  assert.equal(changed.hubFieldMismatches, 1);
  assert.equal(changed.membershipFieldMismatches, 1);
  assert.equal(changed.mismatchTotal, 3);
});

test("migration preparation fails closed for an unusable hub location", () => {
  const source = sourceFixture();
  source.mongoHubs[0] = {
    ...(source.mongoHubs[0] as Record<string, unknown>),
    location: { coordinates: [0, 0], address: "Village market" },
  };
  assert.throws(
    () => prepareIdentityHubMigration(source),
    /missing or placeholder location/,
  );
});

test("migration preparation never promotes a normal user to hub manager", () => {
  const source = sourceFixture();
  source.mongoUsers[0] = {
    ...(source.mongoUsers[0] as Record<string, unknown>),
    role: "user",
  };
  assert.throws(
    () => prepareIdentityHubMigration(source),
    /authorized manager role/,
  );
});
