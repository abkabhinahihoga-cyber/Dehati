import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

function source(relativePath: string): string {
  return readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("Supabase core schema protects commerce and financial invariants", () => {
  const migration = source("supabase/migrations/202608190001_core_platform.sql");

  assert.match(migration, /extensions\.geography\(Point, 4326\)/);
  assert.match(migration, /create table public\.fulfillments/);
  assert.match(migration, /unique \(order_id, merchant_user_id\)/);
  assert.match(migration, /amount_paise bigint not null check \(amount_paise <> 0\)/);
  assert.match(migration, /assert_balanced_ledger_transaction/);
  assert.match(migration, /create table public\.outbox_events/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /revoke all on table public\.%I from anon, authenticated/);
});

test("all four product shells have explicit relational foundations", () => {
  const core = source("supabase/migrations/202608190001_core_platform.sql");
  const shells = source("supabase/migrations/202608190002_four_shells.sql");

  assert.match(core, /create table public\.products/);
  assert.match(shells, /create table public\.study_courses/);
  assert.match(shells, /create table public\.job_opportunities/);
  assert.match(shells, /create table public\.affiliate_clicks/);
  assert.match(shells, /create table public\.cashback_claims/);
  assert.match(shells, /paid_ledger_transaction_id uuid references public\.ledger_transactions/);
});

test("settings cutover is feature-flagged and keeps the service key server-only", () => {
  const service = source("src/modules/platform/settings/service.ts");
  const supabase = source("src/modules/platform/settings/supabase-repository.ts");
  const env = source(".env.example");

  assert.match(service, /DATA_SETTINGS_PROVIDER/);
  assert.match(service, /provider !== "mongodb" && provider !== "supabase"/);
  assert.match(supabase, /import "server-only"/);
  assert.match(supabase, /SUPABASE_SECRET_KEY/);
  assert.match(supabase, /legacyAuthorization/);
  assert.doesNotMatch(env, /NEXT_PUBLIC_SUPABASE_(?:SECRET|SERVICE_ROLE)_KEY/);
});

test("admin settings and seller applications no longer import the Settings model", () => {
  for (const route of [
    "src/app/api/admin/settings/route.ts",
    "src/app/api/seller/apply/route.ts",
  ]) {
    const contents = source(route);
    assert.doesNotMatch(contents, /models\/settings\.model/);
    assert.match(contents, /PlatformSettings|getPlatformSettings|savePlatformSettings/);
  }
});
