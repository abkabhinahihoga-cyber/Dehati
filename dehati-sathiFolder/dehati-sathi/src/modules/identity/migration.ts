import {
  isRecord,
  mapLegacyRole,
  normalizedEmail,
  normalizedMobile,
  objectId,
  recordCoordinates,
  stringValue,
  type TargetAppRole,
} from "./preflight.ts";

type AccountStatus = "active" | "blocked";
type MembershipRole = "user" | "seller" | "hub" | "delivery_worker";
type MembershipStatus = "pending" | "approved" | "rejected" | "suspended";

export type AppUserMigrationRow = {
  legacy_mongo_id: string;
  auth_subject: string;
  name: string;
  mobile: string | null;
  email: string | null;
  image_url: string | null;
  role: TargetAppRole;
  status: AccountStatus;
  language: "hi" | "en";
  location: string | null;
  address: Record<string, unknown>;
  metadata: Record<string, unknown>;
};

export type HubMigrationRow = {
  legacy_mongo_id: string;
  name: string;
  status: AccountStatus;
  location: string;
  address: Record<string, unknown>;
  coverage_radius_m: number;
  service_config: Record<string, unknown>;
};

export type MembershipIntent = {
  hubLegacyMongoId: string;
  userLegacyMongoId: string;
  role: MembershipRole;
  status: MembershipStatus;
};

export type HubMembershipMigrationRow = {
  hub_id: string;
  user_id: string;
  role: MembershipRole;
  status: MembershipStatus;
  approved_at: string | null;
};

export type PreparedIdentityHubMigration = {
  users: AppUserMigrationRow[];
  hubs: HubMigrationRow[];
  membershipIntents: MembershipIntent[];
};

export type IdentityHubVerification = {
  usersMissing: number;
  userFieldMismatches: number;
  hubsMissing: number;
  hubFieldMismatches: number;
  membershipsMissing: number;
  membershipFieldMismatches: number;
  mismatchTotal: number;
};

function requiredObjectId(value: unknown, label: string): string {
  const id = objectId(value);
  if (!id) throw new Error(`${label} is not a valid MongoDB ObjectId.`);
  return id;
}

function requiredName(value: unknown, label: string, maxLength: number): string {
  const name = stringValue(value);
  if (!name) throw new Error(`${label} is missing.`);
  if (name.length > maxLength) throw new Error(`${label} exceeds ${maxLength} characters.`);
  return name;
}

function migrationMobile(value: unknown): string | null {
  const mobile = normalizedMobile(value);
  if (mobile === "invalid") throw new Error("A user has an invalid mobile number.");
  return mobile;
}

function migrationEmail(value: unknown): string | null {
  const email = normalizedEmail(value);
  if (email === "invalid") throw new Error("A user has an invalid email address.");
  return email;
}

function point(value: unknown, allowPlaceholder: boolean): string | null {
  const location = recordCoordinates(value);
  if (!location) return null;
  if (!allowPlaceholder && location[0] === 0 && location[1] === 0) return null;
  return `POINT(${location[0]} ${location[1]})`;
}

function address(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};
  const line1 = stringValue(value.address);
  return line1 ? { line1 } : {};
}

function accountStatus(user: Record<string, unknown>): AccountStatus {
  return user.isBlocked === true ? "blocked" : "active";
}

function membershipRole(role: TargetAppRole): Exclude<MembershipRole, "hub"> {
  if (role === "seller" || role === "delivery_worker") return role;
  return "user";
}

function membershipStatus(
  user: Record<string, unknown>,
  role: Exclude<MembershipRole, "hub">,
  hubActive: boolean,
): MembershipStatus {
  if (user.isBlocked === true || !hubActive) return "suspended";
  if (role === "seller") {
    if (user.sellerStatus === "approved") return "approved";
    if (user.sellerStatus === "rejected") return "rejected";
    return "pending";
  }
  if (role === "delivery_worker") {
    if (user.deliveryStatus === "approved") return "approved";
    if (user.deliveryStatus === "rejected") return "rejected";
    return "pending";
  }
  return "approved";
}

function metadata(user: Record<string, unknown>): Record<string, unknown> {
  return {
    migration_source: "mongodb",
    profile_complete: user.isNewUser !== true,
    seller_status: stringValue(user.sellerStatus) || "none",
    delivery_status: stringValue(user.deliveryStatus) || "none",
  };
}

function serviceConfig(hub: Record<string, unknown>): Record<string, unknown> {
  const config: Record<string, unknown> = { migration_source: "mongodb" };
  const autoAssignTime = stringValue(hub.autoAssignTime);
  const h3Index = stringValue(hub.h3Index);
  if (autoAssignTime) config.auto_assign_time = autoAssignTime;
  if (h3Index) config.h3_index = h3Index;
  return config;
}

export function prepareIdentityHubMigration(input: {
  mongoUsers: unknown[];
  mongoHubs: unknown[];
}): PreparedIdentityHubMigration {
  const mongoUsers = input.mongoUsers.filter(isRecord);
  const mongoHubs = input.mongoHubs.filter(isRecord);
  if (mongoUsers.length !== input.mongoUsers.length) {
    throw new Error("MongoDB returned a non-object user record.");
  }
  if (mongoHubs.length !== input.mongoHubs.length) {
    throw new Error("MongoDB returned a non-object hub record.");
  }

  const hubsById = new Map<string, Record<string, unknown>>();
  const managerHubByUserId = new Map<string, string>();
  const hubs = mongoHubs.map((hub): HubMigrationRow => {
    const legacyId = requiredObjectId(hub._id, "Hub ID");
    const name = requiredName(hub.name, "Hub name", 160);
    const location = point(hub.location, false);
    if (!location) throw new Error("A hub has a missing or placeholder location.");
    const hubAddress = address(hub.location);
    if (!stringValue(hubAddress.line1)) throw new Error("A hub address is missing.");

    const radiusKm = hub.coverageRadius;
    if (
      typeof radiusKm !== "number" ||
      !Number.isFinite(radiusKm) ||
      radiusKm < 0.1 ||
      radiusKm > 50
    ) {
      throw new Error("A hub coverage radius is invalid.");
    }

    const managerId = requiredObjectId(hub.managerId, "Hub manager ID");
    if (managerHubByUserId.has(managerId)) {
      throw new Error("A manager is assigned to more than one hub.");
    }
    managerHubByUserId.set(managerId, legacyId);
    hubsById.set(legacyId, hub);

    return {
      legacy_mongo_id: legacyId,
      name,
      status: hub.isActive === false ? "blocked" : "active",
      location,
      address: hubAddress,
      coverage_radius_m: Math.round(radiusKm * 1_000),
      service_config: serviceConfig(hub),
    };
  });

  const sourceUsersById = new Map<string, Record<string, unknown>>();
  const users = mongoUsers.map((user): AppUserMigrationRow => {
    const legacyId = requiredObjectId(user._id, "User ID");
    const name = requiredName(user.name, "User name", 120);
    const mobile = migrationMobile(user.mobile);
    const email = migrationEmail(user.email);
    if (!mobile && !email) throw new Error("A user has no mobile number or email address.");
    const role = mapLegacyRole(user.role);
    if (!role) throw new Error("A user has an unsupported role.");
    sourceUsersById.set(legacyId, user);

    return {
      legacy_mongo_id: legacyId,
      auth_subject: legacyId,
      name,
      mobile,
      email,
      image_url: stringValue(user.image),
      role,
      status: accountStatus(user),
      language: user.language === "hi" ? "hi" : "en",
      location: point(user.location, false),
      address: address(user.location),
      metadata: metadata(user),
    };
  });

  const membershipByKey = new Map<string, MembershipIntent>();
  for (const [userId, user] of sourceUsersById) {
    const hubId = objectId(user.connectedHub);
    if (!hubId) continue;
    const hub = hubsById.get(hubId);
    if (!hub) throw new Error("A user is linked to an unknown hub.");
    const role = mapLegacyRole(user.role);
    if (!role) throw new Error("A linked user has an unsupported role.");
    const targetRole = membershipRole(role);
    membershipByKey.set(`${hubId}:${userId}`, {
      hubLegacyMongoId: hubId,
      userLegacyMongoId: userId,
      role: targetRole,
      status: membershipStatus(user, targetRole, hub.isActive !== false),
    });
  }

  for (const [managerId, hubId] of managerHubByUserId) {
    const manager = sourceUsersById.get(managerId);
    const hub = hubsById.get(hubId);
    if (!manager || !hub) throw new Error("A hub manager does not resolve to a source user.");
    if (manager.role !== "hub" && manager.role !== "admin") {
      throw new Error("A hub manager does not have an authorized manager role.");
    }
    if (hub.isActive !== false && manager.isBlocked === true) {
      throw new Error("An active hub has a blocked manager.");
    }
    const connectedHubId = objectId(manager.connectedHub);
    if (connectedHubId && connectedHubId !== hubId) {
      throw new Error("A hub manager is linked to a different hub.");
    }
    membershipByKey.set(`${hubId}:${managerId}`, {
      hubLegacyMongoId: hubId,
      userLegacyMongoId: managerId,
      role: "hub",
      status: manager.isBlocked === true || hub.isActive === false ? "suspended" : "approved",
    });
  }

  return {
    users,
    hubs,
    membershipIntents: [...membershipByKey.values()],
  };
}

export function resolveHubMembershipRows(
  intents: MembershipIntent[],
  userIdsByLegacyId: Map<string, string>,
  hubIdsByLegacyId: Map<string, string>,
  approvedAt: string,
  existingApprovalByMembership = new Map<string, string>(),
): HubMembershipMigrationRow[] {
  return intents.map((intent) => {
    const hubId = hubIdsByLegacyId.get(intent.hubLegacyMongoId);
    const userId = userIdsByLegacyId.get(intent.userLegacyMongoId);
    if (!hubId || !userId) throw new Error("A migrated hub membership could not resolve UUIDs.");
    const membershipKey = `${hubId}:${userId}`;
    return {
      hub_id: hubId,
      user_id: userId,
      role: intent.role,
      status: intent.status,
      approved_at: intent.status === "approved"
        ? existingApprovalByMembership.get(membershipKey) || approvedAt
        : null,
    };
  });
}

function valuesMatch(actual: unknown, expected: unknown): boolean {
  return actual === expected;
}

export function verifyIdentityHubMigration(input: {
  expected: PreparedIdentityHubMigration;
  expectedMemberships: HubMembershipMigrationRow[];
  actualUsers: unknown[];
  actualHubs: unknown[];
  actualMemberships: unknown[];
}): IdentityHubVerification {
  const actualUsers = input.actualUsers.filter(isRecord);
  const actualHubs = input.actualHubs.filter(isRecord);
  const actualMemberships = input.actualMemberships.filter(isRecord);
  const usersByLegacyId = new Map(
    actualUsers.map((row) => [stringValue(row.legacy_mongo_id), row] as const),
  );
  const hubsByLegacyId = new Map(
    actualHubs.map((row) => [stringValue(row.legacy_mongo_id), row] as const),
  );
  const membershipsByKey = new Map(
    actualMemberships.map((row) => [
      `${stringValue(row.hub_id)}:${stringValue(row.user_id)}`,
      row,
    ] as const),
  );

  let usersMissing = 0;
  let userFieldMismatches = 0;
  for (const expected of input.expected.users) {
    const actual = usersByLegacyId.get(expected.legacy_mongo_id);
    if (!actual) {
      usersMissing += 1;
      continue;
    }
    const mismatch =
      !valuesMatch(actual.auth_subject, expected.auth_subject) ||
      !valuesMatch(actual.name, expected.name) ||
      !valuesMatch(actual.mobile, expected.mobile) ||
      !valuesMatch(actual.email, expected.email) ||
      !valuesMatch(actual.image_url, expected.image_url) ||
      !valuesMatch(actual.role, expected.role) ||
      !valuesMatch(actual.status, expected.status) ||
      !valuesMatch(actual.language, expected.language) ||
      Boolean(actual.location) !== Boolean(expected.location);
    if (mismatch) userFieldMismatches += 1;
  }

  let hubsMissing = 0;
  let hubFieldMismatches = 0;
  for (const expected of input.expected.hubs) {
    const actual = hubsByLegacyId.get(expected.legacy_mongo_id);
    if (!actual) {
      hubsMissing += 1;
      continue;
    }
    const mismatch =
      !valuesMatch(actual.name, expected.name) ||
      !valuesMatch(actual.status, expected.status) ||
      !valuesMatch(actual.coverage_radius_m, expected.coverage_radius_m) ||
      !actual.location;
    if (mismatch) hubFieldMismatches += 1;
  }

  let membershipsMissing = 0;
  let membershipFieldMismatches = 0;
  for (const expected of input.expectedMemberships) {
    const actual = membershipsByKey.get(`${expected.hub_id}:${expected.user_id}`);
    if (!actual) {
      membershipsMissing += 1;
      continue;
    }
    if (actual.role !== expected.role || actual.status !== expected.status) {
      membershipFieldMismatches += 1;
    }
  }

  const mismatchTotal =
    usersMissing +
    userFieldMismatches +
    hubsMissing +
    hubFieldMismatches +
    membershipsMissing +
    membershipFieldMismatches;
  return {
    usersMissing,
    userFieldMismatches,
    hubsMissing,
    hubFieldMismatches,
    membershipsMissing,
    membershipFieldMismatches,
    mismatchTotal,
  };
}
