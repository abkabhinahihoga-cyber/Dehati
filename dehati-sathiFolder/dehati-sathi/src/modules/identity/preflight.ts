type UnknownRecord = Record<string, unknown>;

export type TargetAppRole =
  | "user"
  | "seller"
  | "hub"
  | "delivery_worker"
  | "admin";

export type IdentityHubPreflightReport = {
  counts: {
    mongoUsers: number;
    mongoHubs: number;
    supabaseUsers: number;
    supabaseHubs: number;
  };
  blockers: Record<string, number>;
  warnings: Record<string, number>;
  blockerTotal: number;
  warningTotal: number;
  safeToBackfill: boolean;
};

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/;
const VALID_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function stringValue(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (
    isRecord(value) &&
    "toHexString" in value &&
    typeof value.toHexString === "function"
  ) {
    const result = value.toHexString.call(value);
    return typeof result === "string" ? result : null;
  }
  return null;
}

export function objectId(value: unknown): string | null {
  const candidate = stringValue(value)?.toLowerCase();
  return candidate && OBJECT_ID_PATTERN.test(candidate) ? candidate : null;
}

export function normalizedMobile(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  const digits = String(value).replace(/\D/g, "").replace(/^0+/, "");
  const mobile = digits.startsWith("91") && digits.length === 12
    ? digits.slice(2)
    : digits;
  return /^[6-9]\d{9}$/.test(mobile) ? mobile : "invalid";
}

export function normalizedEmail(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  const email = String(value).trim().toLowerCase();
  return VALID_EMAIL_PATTERN.test(email) ? email : "invalid";
}

function coordinates(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [lng, lat] = value;
  if (
    typeof lng !== "number" ||
    !Number.isFinite(lng) ||
    lng < -180 ||
    lng > 180 ||
    typeof lat !== "number" ||
    !Number.isFinite(lat) ||
    lat < -90 ||
    lat > 90
  ) {
    return null;
  }
  return [lng, lat];
}

export function recordCoordinates(value: unknown): [number, number] | null {
  return isRecord(value) ? coordinates(value.coordinates) : null;
}

function duplicateValueCount(values: (string | null)[]): number {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (!value || value === "invalid") continue;
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  return [...counts.values()].filter((count) => count > 1).length;
}

function sumCounts(counts: Record<string, number>): number {
  return Object.values(counts).reduce((total, count) => total + count, 0);
}

export function mapLegacyRole(value: unknown): TargetAppRole | null {
  if (value === "deliveryBoy") return "delivery_worker";
  if (
    value === "user" ||
    value === "seller" ||
    value === "hub" ||
    value === "admin"
  ) {
    return value;
  }
  return null;
}

export function analyzeIdentityHubPreflight(input: {
  mongoUsers: unknown[];
  mongoHubs: unknown[];
  supabaseUsers: unknown[];
  supabaseHubs: unknown[];
}): IdentityHubPreflightReport {
  const mongoUsers = input.mongoUsers.filter(isRecord);
  const mongoHubs = input.mongoHubs.filter(isRecord);
  const supabaseUsers = input.supabaseUsers.filter(isRecord);
  const supabaseHubs = input.supabaseHubs.filter(isRecord);

  const userIds = new Set(
    mongoUsers.map((user) => objectId(user._id)).filter((id): id is string => Boolean(id)),
  );
  const hubsById = new Map(
    mongoHubs
      .map((hub) => [objectId(hub._id), hub] as const)
      .filter((entry): entry is readonly [string, UnknownRecord] => Boolean(entry[0])),
  );
  const userMobiles = mongoUsers.map((user) => normalizedMobile(user.mobile));
  const userEmails = mongoUsers.map((user) => normalizedEmail(user.email));

  const supabaseUsersByLegacyId = new Map(
    supabaseUsers
      .map((user) => [objectId(user.legacy_mongo_id), user] as const)
      .filter((entry): entry is readonly [string, UnknownRecord] => Boolean(entry[0])),
  );
  const supabaseHubsByLegacyId = new Map(
    supabaseHubs
      .map((hub) => [objectId(hub.legacy_mongo_id), hub] as const)
      .filter((entry): entry is readonly [string, UnknownRecord] => Boolean(entry[0])),
  );
  const supabaseMobileOwners = new Map<string, string | null>();
  const supabaseEmailOwners = new Map<string, string | null>();
  const supabaseAuthSubjectOwners = new Map<string, string | null>();
  for (const user of supabaseUsers) {
    const legacyId = objectId(user.legacy_mongo_id);
    const mobile = normalizedMobile(user.mobile);
    const email = normalizedEmail(user.email);
    const authSubject = stringValue(user.auth_subject);
    if (mobile && mobile !== "invalid") supabaseMobileOwners.set(mobile, legacyId);
    if (email && email !== "invalid") supabaseEmailOwners.set(email, legacyId);
    if (authSubject) supabaseAuthSubjectOwners.set(authSubject, legacyId);
  }

  let orphanHubLinks = 0;
  let inactiveHubLinks = 0;
  let placeholderUserLocations = 0;
  let missingUserLocations = 0;
  let incompleteEmailOnlyUsers = 0;
  let supabaseUserConflicts = 0;
  for (const user of mongoUsers) {
    const legacyId = objectId(user._id);
    const connectedHubId = objectId(user.connectedHub);
    if (user.connectedHub && !connectedHubId) orphanHubLinks += 1;
    if (connectedHubId) {
      const linkedHub = hubsById.get(connectedHubId);
      if (!linkedHub) orphanHubLinks += 1;
      else if (linkedHub.isActive === false) inactiveHubLinks += 1;
    }

    const location = recordCoordinates(user.location);
    if (!location) missingUserLocations += 1;
    else if (location[0] === 0 && location[1] === 0) placeholderUserLocations += 1;

    if (
      user.isNewUser === true &&
      normalizedEmail(user.email) &&
      !normalizedMobile(user.mobile)
    ) {
      incompleteEmailOnlyUsers += 1;
    }

    if (!legacyId) continue;
    const existing = supabaseUsersByLegacyId.get(legacyId);
    const mobile = normalizedMobile(user.mobile);
    const email = normalizedEmail(user.email);
    const role = mapLegacyRole(user.role);
    const status = user.isBlocked === true ? "blocked" : "active";
    if (existing) {
      if (
        normalizedMobile(existing.mobile) !== mobile ||
        normalizedEmail(existing.email) !== email ||
        existing.role !== role ||
        existing.status !== status ||
        (stringValue(existing.auth_subject) !== null &&
          stringValue(existing.auth_subject) !== legacyId)
      ) {
        supabaseUserConflicts += 1;
      }
    }
    if (
      mobile &&
      mobile !== "invalid" &&
      supabaseMobileOwners.has(mobile) &&
      supabaseMobileOwners.get(mobile) !== legacyId
    ) {
      supabaseUserConflicts += 1;
    }
    if (
      email &&
      email !== "invalid" &&
      supabaseEmailOwners.has(email) &&
      supabaseEmailOwners.get(email) !== legacyId
    ) {
      supabaseUserConflicts += 1;
    }
    if (
      supabaseAuthSubjectOwners.has(legacyId) &&
      supabaseAuthSubjectOwners.get(legacyId) !== legacyId
    ) {
      supabaseUserConflicts += 1;
    }
  }

  let invalidHubLocations = 0;
  let hubsMissingAddresses = 0;
  let hubsMissingManagers = 0;
  let orphanHubManagers = 0;
  let hubManagerRoleMismatches = 0;
  let blockedActiveHubManagers = 0;
  let hubManagerLinkMismatches = 0;
  let invalidCoverageRadii = 0;
  let supabaseHubConflicts = 0;
  const managerCounts = new Map<string, number>();
  const usersById = new Map(
    mongoUsers
      .map((user) => [objectId(user._id), user] as const)
      .filter((entry): entry is readonly [string, UnknownRecord] => Boolean(entry[0])),
  );
  for (const hub of mongoHubs) {
    const legacyId = objectId(hub._id);
    const location = recordCoordinates(hub.location);
    if (!location || (location[0] === 0 && location[1] === 0)) invalidHubLocations += 1;

    const address = isRecord(hub.location) ? stringValue(hub.location.address) : null;
    if (!address) hubsMissingAddresses += 1;

    const radius = hub.coverageRadius;
    if (typeof radius !== "number" || !Number.isFinite(radius) || radius < 0.1 || radius > 50) {
      invalidCoverageRadii += 1;
    }

    const managerId = objectId(hub.managerId);
    if (!managerId) hubsMissingManagers += 1;
    else {
      managerCounts.set(managerId, (managerCounts.get(managerId) || 0) + 1);
      const manager = usersById.get(managerId);
      if (!manager) orphanHubManagers += 1;
      else {
        if (manager.role !== "hub" && manager.role !== "admin") {
          hubManagerRoleMismatches += 1;
        }
        if (hub.isActive !== false && manager.isBlocked === true) {
          blockedActiveHubManagers += 1;
        }
        const managerHubId = objectId(manager.connectedHub);
        if (managerHubId && managerHubId !== legacyId) {
          hubManagerLinkMismatches += 1;
        }
      }
    }

    if (legacyId) {
      const existing = supabaseHubsByLegacyId.get(legacyId);
      const coverageRadiusM = typeof radius === "number" ? Math.round(radius * 1_000) : null;
      if (existing && (
        existing.name !== hub.name ||
        existing.status !== (hub.isActive === false ? "blocked" : "active") ||
        existing.coverage_radius_m !== coverageRadiusM
      )) {
        supabaseHubConflicts += 1;
      }
    }
  }

  const blockers = {
    invalidUserIds: mongoUsers.length - userIds.size,
    invalidHubIds: mongoHubs.length - hubsById.size,
    usersMissingNames: mongoUsers.filter((user) => !stringValue(user.name)).length,
    usersWithOversizedNames: mongoUsers.filter(
      (user) => (stringValue(user.name)?.length || 0) > 120,
    ).length,
    usersMissingIdentity: mongoUsers.filter(
      (user) => !normalizedMobile(user.mobile) && !normalizedEmail(user.email),
    ).length,
    invalidMobiles: userMobiles.filter((mobile) => mobile === "invalid").length,
    invalidEmails: userEmails.filter((email) => email === "invalid").length,
    duplicateMobiles: duplicateValueCount(userMobiles),
    duplicateEmails: duplicateValueCount(userEmails),
    invalidRoles: mongoUsers.filter((user) => !mapLegacyRole(user.role)).length,
    orphanHubLinks,
    invalidHubLocations,
    hubsMissingNames: mongoHubs.filter((hub) => !stringValue(hub.name)).length,
    hubsWithOversizedNames: mongoHubs.filter(
      (hub) => (stringValue(hub.name)?.length || 0) > 160,
    ).length,
    hubsMissingAddresses,
    hubsMissingManagers,
    orphanHubManagers,
    hubManagerRoleMismatches,
    blockedActiveHubManagers,
    hubManagerLinkMismatches,
    managersAssignedToMultipleHubs: [...managerCounts.values()].filter(
      (count) => count > 1,
    ).length,
    invalidCoverageRadii,
    supabaseUserConflicts,
    supabaseHubConflicts,
  };
  const warnings = {
    missingUserLocations,
    placeholderUserLocations,
    incompleteEmailOnlyUsers,
    inactiveHubLinks,
    usersAlreadyBackfilled: supabaseUsersByLegacyId.size,
    hubsAlreadyBackfilled: supabaseHubsByLegacyId.size,
  };
  const blockerTotal = sumCounts(blockers);
  const warningTotal = sumCounts(warnings);

  return {
    counts: {
      mongoUsers: mongoUsers.length,
      mongoHubs: mongoHubs.length,
      supabaseUsers: supabaseUsers.length,
      supabaseHubs: supabaseHubs.length,
    },
    blockers,
    warnings,
    blockerTotal,
    warningTotal,
    safeToBackfill: blockerTotal === 0,
  };
}
