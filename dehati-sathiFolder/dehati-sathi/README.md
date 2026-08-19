# Dehati Sathi

Dehati Sathi is a Hindi-first rural platform with four connected shells:

- Bazaar for farmer and household buying, selling, hubs, and delivery
- Study Zone for books and learning content
- Jobs for local work, quality review, and earnings
- Bachat for partner offers and tracked cashback

The product is intentionally one platform with shared identity, hubs, ledger, notifications, and trust controls. Its target architecture is a modular monolith, not four duplicated apps and not premature microservices.

## Stack

- Next.js App Router, React, and strict TypeScript
- Auth.js with the current verified WhatsApp OTP journey
- Supabase PostgreSQL, PostGIS, and versioned SQL migrations as the target system of record
- MongoDB as a temporary compatibility store during per-module migration
- Redis for rate limits, cache, and asynchronous coordination
- authenticated Socket.IO during the realtime transition
- Cloudinary for transformed media

Read the [target architecture](docs/architecture/ADR-001-target-platform.md) and [migration roadmap](docs/architecture/supabase-migration-roadmap.md) before changing persistence code.

## Local development

Copy `.env.example` to `.env.local`, fill only the services needed locally, then run:

```bash
npm install
npm run dev
```

The Socket.IO service lives in the sibling `../socketServer` directory and has separate shared-secret requirements documented in `.env.example`.

## Quality gates

```bash
npm test
npm run typecheck
npm run socket:check
npm run build
```

## Database migration rule

Do not replace Mongoose calls route by route or enable blind dual writes. Add a repository boundary, backfill into PostgreSQL, reconcile staging reads and financial totals, switch one module behind a feature flag, observe it, and only then remove the MongoDB implementation.

The first supported slice is platform settings:

```text
DATA_SETTINGS_PROVIDER=mongodb   # safe default
DATA_SETTINGS_PROVIDER=supabase  # after migrations and backfill
```

For local realtime development, configure matching private secrets for the
Next.js app and sibling socket server without printing them:

```bash
npm run dev:configure-realtime
```

The command preserves valid existing secrets, generates missing values, copies
the existing `REDIS_URL` to the socket server, and writes only to gitignored
local environment files. Restart both development servers afterward.

Supabase secret-key and database credentials are server secrets. They must never use a `NEXT_PUBLIC_` prefix. New projects should use `SUPABASE_SECRET_KEY`; the legacy service-role variable exists only as a temporary compatibility fallback.
