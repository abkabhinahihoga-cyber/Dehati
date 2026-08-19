import mongoose from "mongoose";

import { analyzeIdentityHubPreflight } from "../src/modules/identity/preflight.ts";

type SupabaseConfiguration = {
  restUrl: string;
  apiKey: string;
  legacyAuthorization: boolean;
};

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

function requestHeaders(configuration: SupabaseConfiguration): HeadersInit {
  const headers: HeadersInit = { apikey: configuration.apiKey };
  if (configuration.legacyAuthorization) {
    headers.authorization = `Bearer ${configuration.apiKey}`;
  }
  return headers;
}

async function readAllRows(
  configuration: SupabaseConfiguration,
  table: "app_users" | "hubs",
  select: string,
): Promise<unknown[]> {
  const pageSize = 1_000;
  const rows: unknown[] = [];

  for (let offset = 0; ; offset += pageSize) {
    const url = new URL(`${configuration.restUrl}/${table}`);
    url.searchParams.set("select", select);
    url.searchParams.set("limit", String(pageSize));
    url.searchParams.set("offset", String(offset));
    const response = await fetch(url, {
      headers: requestHeaders(configuration),
      cache: "no-store",
    });
    if (!response.ok) {
      const details = await response.text();
      throw new Error(
        `Supabase ${table} read failed (${response.status}): ${details.slice(0, 300)}`,
      );
    }

    const page = (await response.json()) as unknown[];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

async function main(): Promise<void> {
  await mongoose.connect(requiredEnvironmentVariable("MONGODB_URL"), {
    serverSelectionTimeoutMS: 10_000,
  });
  const database = mongoose.connection.db;
  if (!database) throw new Error("MongoDB connection did not expose a database.");

  const configuration = supabaseConfiguration();
  const [mongoUsers, mongoHubs, supabaseUsers, supabaseHubs] = await Promise.all([
    database.collection("users").find(
      {},
      {
        projection: {
          _id: 1,
          name: 1,
          email: 1,
          mobile: 1,
          role: 1,
          isBlocked: 1,
          isNewUser: 1,
          language: 1,
          connectedHub: 1,
          location: 1,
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
          coverageRadius: 1,
          autoAssignTime: 1,
          isActive: 1,
        },
      },
    ).toArray(),
    readAllRows(
      configuration,
      "app_users",
      "legacy_mongo_id,auth_subject,mobile,email,role,status",
    ),
    readAllRows(
      configuration,
      "hubs",
      "legacy_mongo_id,name,status,coverage_radius_m",
    ),
  ]);

  const report = analyzeIdentityHubPreflight({
    mongoUsers,
    mongoHubs,
    supabaseUsers,
    supabaseHubs,
  });
  console.log(JSON.stringify(report, null, 2));
  console.log(
    report.safeToBackfill
      ? "Identity/hub data passed the read-only preflight."
      : "Identity/hub data has blockers. No records were written.",
  );
  if (!report.safeToBackfill) process.exitCode = 2;
}

main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unknown preflight failure.";
    console.error(`Identity/hub preflight failed: ${message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
