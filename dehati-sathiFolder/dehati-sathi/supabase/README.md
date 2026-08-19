# Supabase database

The SQL files in `migrations/` define the target PostgreSQL schema. They are an incremental migration target; MongoDB remains required until a module completes the reconciliation and cutover checklist in `docs/architecture/supabase-migration-roadmap.md`.

## Safe setup

1. Create separate Supabase development, staging, and production projects.
2. Link the development project with the Supabase CLI.
3. Apply the migrations to development, then run the Security and Performance advisors.
4. Backfill and reconcile a single module in staging before enabling its provider flag.
5. Never paste a secret/service-role key into client code or a `NEXT_PUBLIC_` variable.

The app currently supports the first cutover slice, `platform_settings`, through `DATA_SETTINGS_PROVIDER`. It defaults to `mongodb`; choosing `supabase` without both server credentials fails closed.

Preview the settings reconciliation before any write:

```bash
npm run db:settings:migrate
```

If the preview reports expected differences, copy the normalized MongoDB settings
to the single Supabase `order_fees` row and verify the result:

```bash
npm run db:settings:migrate -- --apply
```

Keep `DATA_SETTINGS_PROVIDER=mongodb` until the applied migration reports no
mismatched fields and the Supabase adapter passes the application checks.

Transactional modules must use the direct PostgreSQL data layer described in the ADR. The REST adapter is intentionally limited to the single-row settings slice and is not a model for order, inventory, or ledger writes.
