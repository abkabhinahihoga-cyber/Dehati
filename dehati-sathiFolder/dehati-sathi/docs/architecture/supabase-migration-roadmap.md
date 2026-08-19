# Supabase migration roadmap

## Non-negotiable rule

Do not replace database calls route by route. First create a module repository boundary, then backfill, compare reads, switch writes, observe, and finally remove the MongoDB implementation.

## Phase 0 — Current stabilization

- Close authentication and ownership bypasses.
- Make inventory, checkout, delivery verification, and settlements atomic.
- Add tests around every financial and ownership boundary.
- Keep MongoDB on Atlas/replica-set mode because current transactions require it.

## Phase 1 — PostgreSQL foundation

- Apply the versioned migrations under `supabase/migrations` to a non-production Supabase project.
- Use separate development, staging, and production projects.
- Configure runtime and migration connection strings separately.
- Enable backup/PITR appropriate to the launch risk.
- Run Supabase Security Advisor and Performance Advisor after each migration.

## Phase 2 — First vertical slice: platform settings

Platform fee and coverage settings are deliberately first because they are small, non-personal, and easy to reconcile.

1. Introduce an `OrderFeeSettingsRepository` contract.
2. Keep MongoDB as the default implementation.
3. Add a server-only Supabase implementation.
4. Backfill the single `order_fees` document.
5. Compare normalized MongoDB and PostgreSQL values in staging.
6. Switch reads and admin writes through a feature flag.
7. Remove direct `Settings` model imports after observation.

## Phase 3 — Identity and hubs

- Run the read-only preflight before creating or updating any identity record:

  ```bash
  npm run db:identity:preflight
  ```

- Treat every reported blocker as a stop condition. The preflight checks
  normalized email/mobile collisions, invalid roles, orphaned hub links,
  unusable hub coordinates, missing managers, and conflicts with rows already
  present in Supabase. It reports counts only and never prints personal data.
- Preview the exact row counts before writing anything:

  ```bash
  npm run db:identity:migrate
  ```

- After reviewing the preview, apply the idempotent backfill and require its
  post-write verification to report zero mismatches:

  ```bash
  npm run db:identity:migrate -- --apply
  ```

- Placeholder `[0,0]` user coordinates become `NULL`. Current Auth.js subjects
  remain mapped to their Mongo IDs, and incomplete email-only accounts remain
  separate until they pass an explicit account-linking flow.
- Backfill users with UUIDs and `legacy_mongo_id` mappings.
- Preserve Auth.js subject mapping; do not force-log-out villagers during migration.
- Backfill hubs and memberships.
- Reconcile every user's hub association and approval state.
- Move geospatial queries to PostGIS and compare results with existing H3/Mongo queries.

## Phase 4 — Catalog and inventory

- Split master products from seller listings.
- Store money in paise and quantity as fixed precision.
- Backfill inventory and verify no negative stock.
- Replace Algolia model hooks with outbox-driven indexing or PostgreSQL search.
- Shadow-read catalog feeds before switching production reads.

## Phase 5 — Orders and fulfillment

- Generate a parent order and one fulfillment per seller/hub.
- Backfill legacy single-seller orders automatically.
- Quarantine multi-seller legacy orders for explicit reconciliation.
- Implement checkout as one PostgreSQL transaction with idempotency.
- Move status changes to fulfillment state transitions with audit events.
- Do not dual-write financial/order state. Use an outbox to update legacy read models if a temporary fallback is required.

## Phase 6 — Ledger, COD, settlements, cashback

- Replace mutable wallet balances with balanced ledger entries.
- Represent COD collection and payout as explicit transactions.
- Link seller settlements to exact order items.
- Add affiliate attribution and cashback as pending/confirmed/reversed ledger events.
- Reconcile every rupee before switching production writes.

## Phase 7 — Jobs, Study, Bachat, messaging

- Migrate each shell independently behind repository interfaces.
- Keep shared identity, hub, ledger, audit, and notification contracts.
- Move chat only after private-channel authorization is integration-tested.

## Required verification for every module

- row counts by status and date;
- orphan and duplicate checks;
- money totals in paise;
- permissions tested as buyer, seller, hub, delivery worker, admin, and unauthenticated user;
- retry/idempotency tests;
- rollback rehearsal;
- production metrics and error budget during the observation window.

## Environment variables

```text
DATA_SETTINGS_PROVIDER=mongodb|supabase
SUPABASE_URL=
SUPABASE_SECRET_KEY=
DATABASE_URL=
DATABASE_MIGRATION_URL=
```

`SUPABASE_SECRET_KEY`, `DATABASE_URL`, and `DATABASE_MIGRATION_URL` are server secrets. None may use the `NEXT_PUBLIC_` prefix. A legacy `SUPABASE_SERVICE_ROLE_KEY` is accepted only as a temporary fallback.
