begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists postgis with schema extensions;
create extension if not exists pg_trgm with schema extensions;

create type public.app_role as enum ('user', 'seller', 'hub', 'delivery_worker', 'admin');
create type public.account_status as enum ('pending', 'active', 'blocked', 'closed');
create type public.membership_status as enum ('pending', 'approved', 'rejected', 'suspended');
create type public.product_kind as enum ('produce', 'grocery', 'book', 'notes', 'service');
create type public.listing_status as enum ('draft', 'active', 'paused', 'sold_out', 'archived');
create type public.order_status as enum ('pending', 'confirmed', 'in_progress', 'partially_completed', 'completed', 'cancelled', 'rejected');
create type public.fulfillment_status as enum ('pending', 'accepted', 'processing', 'ready', 'picked_up', 'quality_check', 'ready_at_hub', 'out_for_delivery', 'delivered', 'completed', 'rejected', 'cancelled', 'under_review');
create type public.fulfillment_method as enum ('farm_pickup', 'hub_pickup', 'home_delivery');
create type public.payment_method as enum ('cod', 'upi', 'wallet', 'mixed');
create type public.delivery_assignment_status as enum ('offered', 'accepted', 'rejected', 'active', 'completed', 'cancelled');
create type public.challenge_purpose as enum ('farm_pickup', 'hub_collection', 'home_delivery', 'seller_handover', 'quality_rejection', 'seller_settlement');
create type public.settlement_status as enum ('pending', 'completed', 'expired', 'cancelled', 'reversed');
create type public.ledger_account_type as enum ('user_wallet', 'seller_payable', 'hub_cash', 'platform_revenue', 'tax_liability', 'cashback_liability', 'settlement_clearing');
create type public.ledger_transaction_status as enum ('pending', 'posted', 'reversed');

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

create table public.app_users (
  id uuid primary key default gen_random_uuid(),
  legacy_mongo_id varchar(24) unique,
  auth_subject text unique,
  name text not null check (char_length(name) between 1 and 120),
  mobile varchar(15) unique,
  email text,
  image_url text,
  role public.app_role not null default 'user',
  status public.account_status not null default 'active',
  language varchar(5) not null default 'hi' check (language in ('hi', 'en')),
  location extensions.geography(Point, 4326),
  address jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check (mobile is not null or email is not null or auth_subject is not null)
);
create unique index app_users_email_lower_uidx on public.app_users (lower(email)) where email is not null;
create index app_users_location_gix on public.app_users using gist (location);
create index app_users_role_status_idx on public.app_users (role, status);

create table public.hubs (
  id uuid primary key default gen_random_uuid(),
  legacy_mongo_id varchar(24) unique,
  name text not null check (char_length(name) between 1 and 160),
  status public.account_status not null default 'active',
  location extensions.geography(Point, 4326) not null,
  address jsonb not null,
  coverage_radius_m integer not null default 3500 check (coverage_radius_m between 100 and 50000),
  service_config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);
create index hubs_location_gix on public.hubs using gist (location);
create index hubs_status_idx on public.hubs (status);

create table public.hub_memberships (
  hub_id uuid not null references public.hubs(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  role public.app_role not null,
  status public.membership_status not null default 'pending',
  approved_by uuid references public.app_users(id),
  approved_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (hub_id, user_id),
  check (role in ('seller', 'hub', 'delivery_worker', 'user'))
);
create index hub_memberships_user_status_idx on public.hub_memberships (user_id, status);
create unique index one_active_hub_manager_uidx on public.hub_memberships (hub_id)
  where role = 'hub' and status = 'approved';

create table public.platform_settings (
  key text primary key,
  value jsonb not null,
  version integer not null default 1 check (version > 0),
  updated_by uuid references public.app_users(id),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

insert into public.platform_settings (key, value)
values (
  'order_fees',
  '{"platformFeeTiers":[{"minAmount":0,"maxAmount":50,"fee":8},{"minAmount":50,"maxAmount":100,"fee":6},{"minAmount":100,"maxAmount":300,"fee":5},{"minAmount":300,"maxAmount":500,"fee":8},{"minAmount":500,"maxAmount":999999,"fee":10}],"platformFeeWholesale":5,"platformFeeRetail":8,"gstPercentage":5,"baseDeliveryFee":5,"deliveryFeePerKm":2,"hubCoverageRadiusKm":3.5,"autoApproveSellers":false}'::jsonb
) on conflict (key) do nothing;

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references public.categories(id),
  slug text not null unique,
  name text not null,
  name_hi text,
  kind public.product_kind not null,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  legacy_mongo_id varchar(24) unique,
  category_id uuid references public.categories(id),
  slug text not null unique,
  name text not null,
  name_hi text,
  description text,
  kind public.product_kind not null,
  unit text not null,
  attributes jsonb not null default '{}'::jsonb,
  media jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  search_document tsvector generated always as (
    to_tsvector('simple', coalesce(name, '') || ' ' || coalesce(name_hi, '') || ' ' || coalesce(description, ''))
  ) stored,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);
create index products_search_gin on public.products using gin (search_document);
create index products_name_trgm_gin on public.products using gin (name gin_trgm_ops);
create index products_category_active_idx on public.products (category_id, is_active);

create table public.product_listings (
  id uuid primary key default gen_random_uuid(),
  legacy_mongo_id varchar(24) unique,
  product_id uuid not null references public.products(id),
  seller_id uuid not null references public.app_users(id),
  hub_id uuid references public.hubs(id),
  status public.listing_status not null default 'draft',
  retail_price_paise bigint not null check (retail_price_paise >= 0),
  wholesale_price_paise bigint not null check (wholesale_price_paise >= 0),
  wholesale_min_quantity numeric(14,3) not null default 3 check (wholesale_min_quantity > 0),
  quality_score numeric(4,2) check (quality_score between 0 and 10),
  location extensions.geography(Point, 4326),
  terms_accepted_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (product_id, seller_id)
);
create index product_listings_feed_idx on public.product_listings (status, product_id, hub_id);
create index product_listings_seller_idx on public.product_listings (seller_id, status);
create index product_listings_location_gix on public.product_listings using gist (location);

create table public.inventory_stocks (
  listing_id uuid primary key references public.product_listings(id) on delete cascade,
  available_quantity numeric(14,3) not null default 0 check (available_quantity >= 0),
  reserved_quantity numeric(14,3) not null default 0 check (reserved_quantity >= 0),
  reorder_level numeric(14,3) not null default 0 check (reorder_level >= 0),
  version bigint not null default 0,
  updated_at timestamptz not null default timezone('utc', now()),
  check (reserved_quantity <= available_quantity)
);

create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.product_listings(id),
  quantity_delta numeric(14,3) not null check (quantity_delta <> 0),
  reason text not null,
  reference_type text,
  reference_id uuid,
  actor_id uuid references public.app_users(id),
  created_at timestamptz not null default timezone('utc', now())
);
create index inventory_movements_listing_created_idx on public.inventory_movements (listing_id, created_at desc);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  legacy_mongo_id varchar(24) unique,
  order_number bigint generated always as identity unique,
  buyer_id uuid not null references public.app_users(id),
  hub_id uuid references public.hubs(id),
  status public.order_status not null default 'pending',
  payment_method public.payment_method not null,
  payment_status text not null default 'pending' check (payment_status in ('pending', 'authorized', 'paid', 'failed', 'refunded', 'partially_refunded')),
  idempotency_key text not null,
  currency char(3) not null default 'INR' check (currency = 'INR'),
  subtotal_paise bigint not null check (subtotal_paise >= 0),
  platform_fee_paise bigint not null default 0 check (platform_fee_paise >= 0),
  delivery_fee_paise bigint not null default 0 check (delivery_fee_paise >= 0),
  tax_paise bigint not null default 0 check (tax_paise >= 0),
  wallet_discount_paise bigint not null default 0 check (wallet_discount_paise >= 0),
  total_paise bigint not null check (total_paise >= 0),
  address_snapshot jsonb not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (buyer_id, idempotency_key),
  check (total_paise = subtotal_paise + platform_fee_paise + delivery_fee_paise + tax_paise - wallet_discount_paise)
);
create index orders_buyer_created_idx on public.orders (buyer_id, created_at desc);
create index orders_hub_status_idx on public.orders (hub_id, status, created_at desc);

create table public.fulfillments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  merchant_user_id uuid not null references public.app_users(id),
  hub_id uuid references public.hubs(id),
  method public.fulfillment_method not null,
  status public.fulfillment_status not null default 'pending',
  seller_subtotal_paise bigint not null check (seller_subtotal_paise >= 0),
  delivery_fee_paise bigint not null default 0 check (delivery_fee_paise >= 0),
  accepted_at timestamptz,
  ready_at timestamptz,
  completed_at timestamptz,
  version bigint not null default 0,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (order_id, merchant_user_id)
);
create index fulfillments_merchant_status_idx on public.fulfillments (merchant_user_id, status, created_at desc);
create index fulfillments_hub_status_idx on public.fulfillments (hub_id, status, created_at desc);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  fulfillment_id uuid not null references public.fulfillments(id) on delete cascade,
  listing_id uuid references public.product_listings(id),
  product_id uuid references public.products(id),
  seller_id uuid not null references public.app_users(id),
  name_snapshot text not null,
  unit_snapshot text not null,
  media_snapshot jsonb not null default '[]'::jsonb,
  unit_price_paise bigint not null check (unit_price_paise >= 0),
  quantity numeric(14,3) not null check (quantity > 0),
  line_total_paise bigint not null check (line_total_paise >= 0),
  created_at timestamptz not null default timezone('utc', now())
);
create index order_items_order_idx on public.order_items (order_id);
create index order_items_fulfillment_idx on public.order_items (fulfillment_id);
create index order_items_seller_idx on public.order_items (seller_id);

create table public.fulfillment_events (
  id bigint generated always as identity primary key,
  fulfillment_id uuid not null references public.fulfillments(id) on delete cascade,
  from_status public.fulfillment_status,
  to_status public.fulfillment_status not null,
  actor_id uuid references public.app_users(id),
  metadata jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default timezone('utc', now())
);
create index fulfillment_events_timeline_idx on public.fulfillment_events (fulfillment_id, occurred_at);

create table public.delivery_assignments (
  id uuid primary key default gen_random_uuid(),
  fulfillment_id uuid not null references public.fulfillments(id),
  delivery_worker_id uuid references public.app_users(id),
  status public.delivery_assignment_status not null default 'offered',
  offered_at timestamptz not null default timezone('utc', now()),
  accepted_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);
create unique index one_live_delivery_assignment_uidx on public.delivery_assignments (fulfillment_id)
  where status in ('offered', 'accepted', 'active');
create index delivery_worker_status_idx on public.delivery_assignments (delivery_worker_id, status);

create table public.verification_challenges (
  id uuid primary key default gen_random_uuid(),
  fulfillment_id uuid references public.fulfillments(id) on delete cascade,
  settlement_id uuid,
  purpose public.challenge_purpose not null,
  code_hash text not null,
  expires_at timestamptz not null,
  failed_attempts smallint not null default 0 check (failed_attempts between 0 and 10),
  locked_until timestamptz,
  consumed_at timestamptz,
  created_by uuid references public.app_users(id),
  created_at timestamptz not null default timezone('utc', now()),
  check ((fulfillment_id is not null)::integer + (settlement_id is not null)::integer = 1)
);
create index verification_challenges_fulfillment_idx on public.verification_challenges (fulfillment_id, purpose);

create table public.settlements (
  id uuid primary key default gen_random_uuid(),
  legacy_mongo_id varchar(24) unique,
  hub_id uuid not null references public.hubs(id),
  seller_id uuid not null references public.app_users(id),
  initiated_by uuid not null references public.app_users(id),
  status public.settlement_status not null default 'pending',
  gross_paise bigint not null check (gross_paise >= 0),
  deduction_paise bigint not null default 0 check (deduction_paise >= 0),
  net_paise bigint not null check (net_paise >= 0),
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check (net_paise = gross_paise - deduction_paise)
);
create unique index one_pending_settlement_per_seller_uidx on public.settlements (hub_id, seller_id)
  where status = 'pending';
alter table public.verification_challenges
  add constraint verification_challenges_settlement_fk
  foreign key (settlement_id) references public.settlements(id) on delete cascade;

create table public.settlement_lines (
  settlement_id uuid not null references public.settlements(id) on delete cascade,
  order_item_id uuid not null references public.order_items(id),
  gross_paise bigint not null check (gross_paise >= 0),
  primary key (settlement_id, order_item_id),
  unique (order_item_id)
);

create table public.ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid references public.app_users(id),
  owner_hub_id uuid references public.hubs(id),
  account_type public.ledger_account_type not null,
  currency char(3) not null default 'INR' check (currency = 'INR'),
  created_at timestamptz not null default timezone('utc', now()),
  check ((owner_user_id is not null)::integer + (owner_hub_id is not null)::integer <= 1)
);
create unique index ledger_user_account_uidx on public.ledger_accounts (owner_user_id, account_type, currency)
  where owner_user_id is not null;
create unique index ledger_hub_account_uidx on public.ledger_accounts (owner_hub_id, account_type, currency)
  where owner_hub_id is not null;

create table public.ledger_transactions (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  reference_type text not null,
  reference_id uuid,
  status public.ledger_transaction_status not null default 'pending',
  description text,
  created_by uuid references public.app_users(id),
  posted_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);

create table public.ledger_entries (
  id bigint generated always as identity primary key,
  transaction_id uuid not null references public.ledger_transactions(id) on delete restrict,
  account_id uuid not null references public.ledger_accounts(id) on delete restrict,
  amount_paise bigint not null check (amount_paise <> 0),
  created_at timestamptz not null default timezone('utc', now()),
  unique (transaction_id, account_id)
);
create index ledger_entries_account_created_idx on public.ledger_entries (account_id, created_at desc);

create or replace function public.assert_balanced_ledger_transaction()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  target_transaction uuid;
  balance bigint;
begin
  target_transaction := coalesce(new.transaction_id, old.transaction_id);
  select coalesce(sum(amount_paise), 0)
    into balance
    from public.ledger_entries
   where transaction_id = target_transaction;
  if balance <> 0 then
    raise exception 'Ledger transaction % is unbalanced by % paise', target_transaction, balance;
  end if;
  return null;
end;
$$;

create constraint trigger ledger_transaction_must_balance
after insert or update or delete on public.ledger_entries
deferrable initially deferred
for each row execute function public.assert_balanced_ledger_transaction();

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  legacy_mongo_id varchar(24) unique,
  kind text not null default 'direct' check (kind in ('direct', 'support', 'order')),
  related_order_id uuid references public.orders(id),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table public.conversation_participants (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  joined_at timestamptz not null default timezone('utc', now()),
  last_read_at timestamptz,
  primary key (conversation_id, user_id)
);
create index conversation_participants_user_idx on public.conversation_participants (user_id, conversation_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  legacy_mongo_id varchar(24) unique,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.app_users(id),
  message_type text not null default 'text' check (message_type in ('text', 'image', 'video', 'audio', 'file', 'system')),
  body text,
  media_url text,
  deleted_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  check (body is not null or media_url is not null)
);
create index messages_conversation_created_idx on public.messages (conversation_id, created_at desc);

create table public.outbox_events (
  id uuid primary key default gen_random_uuid(),
  aggregate_type text not null,
  aggregate_id uuid not null,
  event_type text not null,
  payload jsonb not null,
  occurred_at timestamptz not null default timezone('utc', now()),
  available_at timestamptz not null default timezone('utc', now()),
  claimed_at timestamptz,
  processed_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  last_error text
);
create index outbox_pending_idx on public.outbox_events (available_at, occurred_at)
  where processed_at is null;

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references public.app_users(id),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  request_id text,
  before_data jsonb,
  after_data jsonb,
  ip_hash text,
  created_at timestamptz not null default timezone('utc', now())
);
create index audit_log_entity_idx on public.audit_log (entity_type, entity_id, created_at desc);
create index audit_log_actor_idx on public.audit_log (actor_id, created_at desc);

create trigger app_users_updated_at before update on public.app_users
for each row execute function public.set_updated_at();
create trigger hubs_updated_at before update on public.hubs
for each row execute function public.set_updated_at();
create trigger hub_memberships_updated_at before update on public.hub_memberships
for each row execute function public.set_updated_at();
create trigger platform_settings_updated_at before update on public.platform_settings
for each row execute function public.set_updated_at();
create trigger categories_updated_at before update on public.categories
for each row execute function public.set_updated_at();
create trigger products_updated_at before update on public.products
for each row execute function public.set_updated_at();
create trigger product_listings_updated_at before update on public.product_listings
for each row execute function public.set_updated_at();
create trigger inventory_stocks_updated_at before update on public.inventory_stocks
for each row execute function public.set_updated_at();
create trigger orders_updated_at before update on public.orders
for each row execute function public.set_updated_at();
create trigger fulfillments_updated_at before update on public.fulfillments
for each row execute function public.set_updated_at();
create trigger delivery_assignments_updated_at before update on public.delivery_assignments
for each row execute function public.set_updated_at();
create trigger settlements_updated_at before update on public.settlements
for each row execute function public.set_updated_at();
create trigger conversations_updated_at before update on public.conversations
for each row execute function public.set_updated_at();

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'app_users', 'hubs', 'hub_memberships', 'platform_settings', 'categories',
    'products', 'product_listings', 'inventory_stocks', 'inventory_movements',
    'orders', 'fulfillments', 'order_items', 'fulfillment_events',
    'delivery_assignments', 'verification_challenges', 'settlements',
    'settlement_lines', 'ledger_accounts', 'ledger_transactions', 'ledger_entries',
    'conversations', 'conversation_participants', 'messages', 'outbox_events', 'audit_log'
  ]
  loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from anon, authenticated', table_name);
  end loop;
end;
$$;

commit;
