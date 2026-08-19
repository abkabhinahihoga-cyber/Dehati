import mongoose from "mongoose";

import {
  prepareIdentityHubMigration,
  resolveHubMembershipRows,
  verifyIdentityHubMigration,
  type HubMembershipMigrationRow,
} from "../src/modules/identity/migration.ts";
import { analyzeIdentityHubPreflight } from "../src/modules/identity/preflight.ts";

type SupabaseConfiguration = {
  restUrl: string;
  apiKey: string;
  legacyAuthorization: boolean;
};

type SupabaseTable = "app_users" | "hubs" | "hub_memberships";

const apply = process.argv.slice(2).includes("--apply");
const unsupportedArguments = process.argv
  .slice(2)
  .filter((argument) => argument !== "--apply");

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is missing.`);
  return value;
}

function supabaseConfiguration(): SupabaseConfiguration {
  const baseUrl = requiredEnvironmentVariable("SUPABASE_URL").replace(/\/$/, "");
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
  const legacyServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const apiKey = secretKey || legacyServiceRoleKey;
  if (!apiKey) throw new Error("SUPABASE_SECRET_KEY is missing.");

  return {
    restUrl: `${baseUrl}/rest/v1`,
    apiKey,
    legacyAuthorization: !secretKey && Boolean(legacyServiceRoleKey),
  };
}

function requestHeaders(
  configuration: SupabaseConfiguration,
  prefer?: string,
): HeadersInit {
  const headers: HeadersInit = {
    apikey: configuration.apiKey,
    "content-type": "application/json",
    ...(prefer ? { prefer } : {}),
  };
  if (configuration.legacyAuthorization) {
    headers.authorization = `Bearer ${configuration.apiKey}`;
  }
  return headers;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function supabaseRequest(
  configuration: SupabaseConfiguration,
  url: URL | string,
  init: RequestInit,
): Promise<Response> {
  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch(url, { ...init, cache: "no-store" });
    if (response.ok) return response;

    const details = await response.text();
    const retryableJwtIncident =
      response.status === 401 && details.includes("JWT issued at future");
    if (retryableJwtIncident && attempt < maxAttempts) {
      await wait(1_000 * 2 ** (attempt - 1));
      continue;
    }
    throw new Error(
      `Supabase request failed (${response.status}): ${details.slice(0, 500)}`,
    );
  }
  throw new Error("Supabase request exhausted all retry attempts.");
}

async function readAllRows(
  configuration: SupabaseConfiguration,
  table: SupabaseTable,
  select: string,
): Promise<unknown[]> {
  const pageSize = 1_000;
  const rows: unknown[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const url = new URL(`${configuration.restUrl}/${table}`);
    url.searchParams.set("select", select);
    url.searchParams.set("limit", String(pageSize));
    url.searchParams.set("offset", String(offset));
    const response = await supabaseRequest(configuration, url, {
      headers: requestHeaders(configuration),
    });
    const page = (await response.json()) as unknown[];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

async function upsertRows(
  configuration: SupabaseConfiguration,
  table: SupabaseTable,
  conflictColumns: string,
  rows: unknown[],
): Promise<void> {
  if (rows.length === 0) return;
  const url = new URL(`${configuration.restUrl}/${table}`);
  url.searchParams.set("on_conflict", conflictColumns);
  await supabaseRequest(configuration, url, {
    method: "POST",
    headers: requestHeaders(
      configuration,
      "resolution=merge-duplicates,return=minimal",
    ),
    body: JSON.stringify(rows),
  });
}

function uuidMap(
  rows: unknown[],
  expectedLegacyIds: string[],
  label: string,
): Map<string, string> {
  const result = new Map<string, string>();
  for (const row of rows) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) continue;
    const id = "id" in row && typeof row.id === "string" ? row.id : null;
    const legacyId =
      "legacy_mongo_id" in row && typeof row.legacy_mongo_id === "string"
        ? row.legacy_mongo_id
        : null;
    if (id && legacyId) result.set(legacyId, id);
  }
  if (expectedLegacyIds.some((legacyId) => !result.has(legacyId))) {
    throw new Error(`Supabase returned an incomplete ${label} UUID mapping.`);
  }
  return result;
}

function existingApprovalMap(rows: unknown[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const row of rows) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) continue;
    const hubId = "hub_id" in row && typeof row.hub_id === "string" ? row.hub_id : null;
    const userId = "user_id" in row && typeof row.user_id === "string" ? row.user_id : null;
    const approvedAt =
      "approved_at" in row && typeof row.approved_at === "string"
        ? row.approved_at
        : null;
    if (hubId && userId && approvedAt) result.set(`${hubId}:${userId}`, approvedAt);
  }
  return result;
}

async function readMongoSource(): Promise<{
  mongoUsers: unknown[];
  mongoHubs: unknown[];
}> {
  const database = mongoose.connection.db;
  if (!database) throw new Error("MongoDB connection did not expose a database.");
  const [mongoUsers, mongoHubs] = await Promise.all([
    database.collection("users").find(
      {},
      {
        projection: {
          _id: 1,
          name: 1,
          email: 1,
          mobile: 1,
          image: 1,
          role: 1,
          isBlocked: 1,
          isNewUser: 1,
          language: 1,
          connectedHub: 1,
          location: 1,
          sellerStatus: 1,
          deliveryStatus: 1,
        },
      },
    ).toArray(),
    database.collection("hubs").find(
      {},
      {
        projection: {
          _id: 1,
          name: 1,
          managerId: 1,
          location: 1,
          h3Index: 1,
          coverageRadius: 1,
          autoAssignTime: 1,
          isActive: 1,
        },
      },
    ).toArray(),
  ]);
  return { mongoUsers, mongoHubs };
}

async function readPreflightTargets(
  configuration: SupabaseConfiguration,
): Promise<{ supabaseUsers: unknown[]; supabaseHubs: unknown[] }> {
  const [supabaseUsers, supabaseHubs] = await Promise.all([
    readAllRows(
      configuration,
      "app_users",
      "id,legacy_mongo_id,auth_subject,mobile,email,role,status",
    ),
    readAllRows(
      configuration,
      "hubs",
      "id,legacy_mongo_id,name,status,coverage_radius_m",
    ),
  ]);
  return { supabaseUsers, supabaseHubs };
}

async function readVerificationTargets(
  configuration: SupabaseConfiguration,
): Promise<{
  actualUsers: unknown[];
  actualHubs: unknown[];
  actualMemberships: unknown[];
}> {
  const [actualUsers, actualHubs, actualMemberships] = await Promise.all([
    readAllRows(
      configuration,
      "app_users",
      "id,legacy_mongo_id,auth_subject,name,mobile,email,image_url,role,status,language,location",
    ),
    readAllRows(
      configuration,
      "hubs",
      "id,legacy_mongo_id,name,status,location,coverage_radius_m",
    ),
    readAllRows(
      configuration,
      "hub_memberships",
      "hub_id,user_id,role,status,approved_at",
    ),
  ]);
  return { actualUsers, actualHubs, actualMemberships };
}

async function main(): Promise<void> {
  if (unsupportedArguments.length > 0) {
    throw new Error(`Unsupported argument(s): ${unsupportedArguments.join(", ")}`);
  }

  await mongoose.connect(requiredEnvironmentVariable("MONGODB_URL"), {
    serverSelectionTimeoutMS: 10_000,
  });
  const configuration = supabaseConfiguration();
  const source = await readMongoSource();
  const targets = await readPreflightTargets(configuration);
  const preflight = analyzeIdentityHubPreflight({ ...source, ...targets });
  if (!preflight.safeToBackfill) {
    console.log(JSON.stringify({ mode: apply ? "apply" : "preview", preflight }, null, 2));
    throw new Error("Identity/hub preflight has blockers; refusing to write.");
  }

  const prepared = prepareIdentityHubMigration(source);
  console.log(JSON.stringify({
    mode: apply ? "apply" : "preview",
    sourceCounts: preflight.counts,
    plannedRows: {
      users: prepared.users.length,
      hubs: prepared.hubs.length,
      memberships: prepared.membershipIntents.length,
    },
    warnings: preflight.warnings,
  }, null, 2));

  if (!apply) {
    console.log("Preview only; run again with --apply to perform the idempotent backfill.");
    return;
  }

  await upsertRows(configuration, "app_users", "legacy_mongo_id", prepared.users);
  await upsertRows(configuration, "hubs", "legacy_mongo_id", prepared.hubs);

  const mappedTargets = await readPreflightTargets(configuration);
  const userIdsByLegacyId = uuidMap(
    mappedTargets.supabaseUsers,
    prepared.users.map((user) => user.legacy_mongo_id),
    "user",
  );
  const hubIdsByLegacyId = uuidMap(
    mappedTargets.supabaseHubs,
    prepared.hubs.map((hub) => hub.legacy_mongo_id),
    "hub",
  );
  const existingMemberships = await readAllRows(
    configuration,
    "hub_memberships",
    "hub_id,user_id,approved_at",
  );
  const expectedMemberships: HubMembershipMigrationRow[] = resolveHubMembershipRows(
    prepared.membershipIntents,
    userIdsByLegacyId,
    hubIdsByLegacyId,
    new Date().toISOString(),
    existingApprovalMap(existingMemberships),
  );
  await upsertRows(
    configuration,
    "hub_memberships",
    "hub_id,user_id",
    expectedMemberships,
  );

  const actual = await readVerificationTargets(configuration);
  const verification = verifyIdentityHubMigration({
    expected: prepared,
    expectedMemberships,
    ...actual,
  });
  console.log(JSON.stringify({ verification }, null, 2));
  if (verification.mismatchTotal > 0) {
    throw new Error("Identity/hub backfill verification found mismatched rows.");
  }
  console.log("Identity and hub data migrated and verified successfully.");
}

main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unknown migration failure.";
    console.error(`Identity/hub migration failed: ${message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
