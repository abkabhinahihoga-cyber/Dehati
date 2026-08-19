import mongoose from "mongoose";

import {
  mismatchedPlatformSettingFields,
  normalizeMongoPlatformSettings,
} from "../src/modules/platform/settings/migration.ts";
import {
  normalizePlatformSettings,
  type PlatformSettings,
} from "../src/modules/platform/settings/types.ts";

type SupabaseSettingsRow = {
  value: unknown;
};

const apply = process.argv.slice(2).includes("--apply");
const unsupportedArguments = process.argv
  .slice(2)
  .filter((argument) => argument !== "--apply");

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is missing.`);
  return value;
}

function supabaseConfiguration(): {
  restUrl: string;
  apiKey: string;
  legacyAuthorization: boolean;
} {
  const baseUrl = requiredEnvironmentVariable("SUPABASE_URL").replace(/\/$/, "");
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
  const legacyServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const apiKey = secretKey || legacyServiceRoleKey;

  if (!apiKey) {
    throw new Error("SUPABASE_SECRET_KEY is missing.");
  }

  return {
    restUrl: `${baseUrl}/rest/v1`,
    apiKey,
    legacyAuthorization: !secretKey && Boolean(legacyServiceRoleKey),
  };
}

function requestHeaders(
  apiKey: string,
  legacyAuthorization: boolean,
  prefer?: string,
): HeadersInit {
  const headers: HeadersInit = {
    apikey: apiKey,
    "content-type": "application/json",
    ...(prefer ? { prefer } : {}),
  };
  if (legacyAuthorization) headers.authorization = `Bearer ${apiKey}`;
  return headers;
}

async function responseError(response: Response): Promise<Error> {
  const details = await response.text();
  return new Error(`Supabase request failed (${response.status}): ${details.slice(0, 500)}`);
}

async function readSupabaseSettings(): Promise<PlatformSettings | null> {
  const { restUrl, apiKey, legacyAuthorization } = supabaseConfiguration();
  const response = await fetch(
    `${restUrl}/platform_settings?key=eq.order_fees&select=value&limit=1`,
    {
      headers: requestHeaders(apiKey, legacyAuthorization),
      cache: "no-store",
    },
  );
  if (!response.ok) throw await responseError(response);

  const rows = (await response.json()) as SupabaseSettingsRow[];
  if (rows.length === 0) return null;
  return normalizePlatformSettings(rows[0].value);
}

async function writeSupabaseSettings(settings: PlatformSettings): Promise<void> {
  const { restUrl, apiKey, legacyAuthorization } = supabaseConfiguration();
  const response = await fetch(`${restUrl}/platform_settings?on_conflict=key`, {
    method: "POST",
    headers: requestHeaders(
      apiKey,
      legacyAuthorization,
      "resolution=merge-duplicates,return=minimal",
    ),
    body: JSON.stringify([{ key: "order_fees", value: settings }]),
    cache: "no-store",
  });
  if (!response.ok) throw await responseError(response);
}

async function main(): Promise<void> {
  if (unsupportedArguments.length > 0) {
    throw new Error(`Unsupported argument(s): ${unsupportedArguments.join(", ")}`);
  }

  const mongoUrl = requiredEnvironmentVariable("MONGODB_URL");
  await mongoose.connect(mongoUrl, { serverSelectionTimeoutMS: 10_000 });

  const mongoSettings = await mongoose.connection.db
    ?.collection("settings")
    .findOne({});
  if (!mongoSettings) {
    throw new Error("MongoDB has no platform settings document; refusing to backfill defaults.");
  }

  const source = normalizeMongoPlatformSettings(mongoSettings);
  const target = await readSupabaseSettings();
  const before = mismatchedPlatformSettingFields(source, target);

  console.log({
    mode: apply ? "apply" : "preview",
    mongoSettingsFound: true,
    supabaseSettingsFound: Boolean(target),
    mismatchedFields: before,
  });

  if (before.length === 0) {
    console.log("Platform settings are already synchronized.");
    return;
  }

  if (!apply) {
    console.log("Preview only; run again with --apply to copy MongoDB settings to Supabase.");
    return;
  }

  await writeSupabaseSettings(source);
  const verifiedTarget = await readSupabaseSettings();
  const after = mismatchedPlatformSettingFields(source, verifiedTarget);
  if (after.length > 0) {
    throw new Error(`Verification failed for field(s): ${after.join(", ")}`);
  }

  console.log("Platform settings migrated and verified successfully.");
}

main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unknown migration failure.";
    console.error(`Platform settings migration failed: ${message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
