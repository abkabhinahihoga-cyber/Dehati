# ADR-001: Target platform architecture

Status: Accepted for incremental migration
Date: 2026-08-19

## Decision

Dehati Sathi will remain a modular monolith while the product and village operating model are still being validated. The web application, API routes, scheduled jobs, and module contracts stay in one repository. A worker process may run separately, but it consumes the same domain contracts and database.

The target transactional database is Supabase PostgreSQL with PostGIS. MongoDB remains a temporary compatibility store until each module is migrated and verified. There will be no big-bang database rewrite.

## Technology responsibilities

| Concern | Decision | Reason |
|---|---|---|
| Web and PWA | Next.js App Router + TypeScript | Preserves the current product and deployment model |
| Application shape | Modular monolith | Four shells share identity, hubs, wallets, notifications, and users; microservices would add failure modes without real scale benefits |
| Transactional data | Supabase PostgreSQL | Orders, inventory, settlements, applications, cashback, and progress need constraints, joins, and transactions |
| Geospatial data | PostGIS | Hub coverage, nearby products, delivery areas, and village search are relational geo queries |
| Server data access | Drizzle ORM + Postgres.js | Typed SQL with explicit transactions and low runtime overhead |
| Schema management | Versioned Supabase SQL migrations | The database must be reproducible and reviewable; dashboard-only changes are forbidden |
| Authentication | Auth.js plus the existing verified WhatsApp OTP flow during migration | Replacing working rural login flows and the database simultaneously creates unnecessary risk |
| Authorization | Server application checks plus database grants/RLS | RLS is defense in depth, not a replacement for domain authorization |
| Realtime | Current authenticated Socket.IO temporarily; evaluate Supabase Realtime after identity migration | Realtime channels must be private and membership-scoped before replacement |
| Queue/cache/rate limits | Redis | Ephemeral coordination does not belong in PostgreSQL tables |
| Media | Cloudinary for transformed images/video; Supabase Storage may hold documents and original files | Supabase Storage is not a substitute for video transformation and delivery |
| Search | PostgreSQL full-text search and `pg_trgm` initially | Algolia is unnecessary cost and synchronization complexity at village-launch scale |
| Async integration | Transactional outbox | Search, notifications, analytics, and realtime events must follow committed data rather than model hooks |
| Money | Integer paise plus an immutable balanced ledger | Floating point wallet balances and editable payout history are not an accounting system |

## Bachat and cashback rule

Cashback is created only from an approved merchant or affiliate-network integration with a verifiable click token and conversion/postback. The platform will not scrape retailers, fabricate discounts, or label an estimated reward as withdrawable money. User-facing states must remain distinct: tracked, pending, confirmed, payable, paid, rejected, and reversed. Only confirmed value may produce ledger entries, and reversals produce compensating entries rather than editing history.

## Sensitive identity data

The current MongoDB worker profile contains document URLs and bank fields that should not become the long-term identity store. PostgreSQL records only a private object reference and verification state. Documents belong in a private bucket with short-lived signed access, audit logging, retention limits, and explicit consent. Bank account values must be encrypted or tokenized through the chosen payout provider; they must not be returned in general profile APIs.

## Module boundaries

The application will be organized around domain modules rather than user-interface pages:

- `identity`: users, sessions, roles, profiles, consent
- `hubs`: hubs, memberships, coverage, service availability
- `bazaar`: catalog, listings, inventory, checkout, fulfillments, delivery
- `ledger`: payments, COD collection, wallet entries, settlements, cashback
- `study`: institutions, courses, resources, access, progress
- `jobs`: opportunities, applications, assignments, quality, earnings
- `bachat`: merchants, affiliate offers, click attribution, cashback claims
- `messaging`: conversations, messages, notifications, realtime authorization
- `platform`: settings, audit, idempotency, outbox, moderation

Modules may call another module through an application service or a published event. They must not import another module's database implementation directly.

## Critical commerce correction

One checkout is not one seller workflow. The target model separates:

1. `orders`: the buyer-facing checkout and totals.
2. `fulfillments`: one seller/hub operational unit with its own status.
3. `order_items`: immutable commercial snapshots assigned to one fulfillment.

This prevents one seller from accepting, rejecting, refunding, or completing another seller's items. The current MongoDB `Order.status` cannot correctly represent a multi-seller checkout and is treated as legacy.

## Security position

During migration, PostgreSQL tables are server-only. `anon` and `authenticated` receive no table privileges. RLS is enabled without permissive policies. Direct browser data access will be considered only after Auth.js identities can be represented in signed Supabase-compatible claims and every relevant policy has integration tests.

The Supabase secret key (or legacy service-role key) must never be exposed through a `NEXT_PUBLIC_` variable or sent to a browser.

## Connection policy

- Runtime serverless traffic uses the Supavisor transaction pooler with prepared statements disabled.
- Schema migrations use a direct or session-pooled connection.
- Long-running workers use a bounded pool, not one connection per job.
- Database connections are created only in server modules.

## Rejected approaches

- **Immediate MongoDB removal:** too much unverified data and too many coupled routes; it would produce downtime and silent financial corruption.
- **Microservices now:** the team and traffic do not justify independent deployments, distributed transactions, or duplicated observability.
- **Supabase for everything:** video transformation, WhatsApp authentication, queues, and every realtime event have different requirements.
- **Direct client CRUD with secret/service-role credentials:** catastrophic authorization failure.
- **Dual writes without reconciliation:** partial failures would make MongoDB and PostgreSQL disagree with no reliable repair path.

## Exit criteria for MongoDB

MongoDB can be removed only when:

- every migrated entity has a stable UUID and recorded legacy Mongo ID;
- backfill counts and financial totals reconcile;
- writes for the module use PostgreSQL as the single source of truth;
- rollback has been tested in staging;
- background consumers use the outbox rather than Mongoose hooks;
- no production route imports the migrated Mongoose model;
- a full launch-day backup and restore rehearsal has succeeded.
