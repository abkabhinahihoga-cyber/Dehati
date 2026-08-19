begin;

create type public.content_status as enum ('draft', 'published', 'archived');
create type public.enrollment_status as enum ('active', 'completed', 'cancelled');
create type public.job_status as enum ('draft', 'open', 'paused', 'filled', 'closed');
create type public.job_application_status as enum ('pending', 'approved', 'rejected', 'withdrawn');
create type public.job_assignment_status as enum ('assigned', 'in_progress', 'submitted', 'quality_check', 'accepted', 'partially_accepted', 'rejected', 'paid', 'cancelled');
create type public.cashback_status as enum ('tracked', 'pending', 'confirmed', 'payable', 'paid', 'rejected', 'reversed');

-- Study Zone: physical books remain Bazaar products. These tables cover learning content.
create table public.study_courses (
  id uuid primary key default gen_random_uuid(),
  legacy_mongo_id varchar(24) unique,
  slug text not null unique,
  title text not null,
  title_hi text,
  description text,
  audience text,
  language varchar(5) not null default 'hi' check (language in ('hi', 'en')),
  status public.content_status not null default 'draft',
  cover_url text,
  published_at timestamptz,
  created_by uuid references public.app_users(id),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);
create index study_courses_status_published_idx on public.study_courses (status, published_at desc);

create table public.study_lessons (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.study_courses(id) on delete cascade,
  slug text not null,
  title text not null,
  title_hi text,
  content_type text not null check (content_type in ('article', 'video', 'audio', 'document', 'quiz')),
  body jsonb not null default '{}'::jsonb,
  media_url text,
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  sort_order integer not null default 0,
  status public.content_status not null default 'draft',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (course_id, slug)
);
create index study_lessons_course_order_idx on public.study_lessons (course_id, sort_order);

create table public.study_enrollments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  course_id uuid not null references public.study_courses(id) on delete cascade,
  status public.enrollment_status not null default 'active',
  enrolled_at timestamptz not null default timezone('utc', now()),
  completed_at timestamptz,
  unique (user_id, course_id)
);
create index study_enrollments_user_status_idx on public.study_enrollments (user_id, status);

create table public.study_progress (
  enrollment_id uuid not null references public.study_enrollments(id) on delete cascade,
  lesson_id uuid not null references public.study_lessons(id) on delete cascade,
  progress_percent numeric(5,2) not null default 0 check (progress_percent between 0 and 100),
  last_position_seconds integer not null default 0 check (last_position_seconds >= 0),
  completed_at timestamptz,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (enrollment_id, lesson_id)
);

-- Jobs and local work: approval, assignment, quality and payment are distinct states.
create table public.job_opportunities (
  id uuid primary key default gen_random_uuid(),
  legacy_mongo_id varchar(24) unique,
  hub_id uuid references public.hubs(id),
  created_by uuid references public.app_users(id),
  title text not null,
  title_hi text,
  category text not null,
  organization_name text not null,
  work_type text not null check (work_type in ('home_based', 'field_work', 'facility')),
  skill_level text not null default 'beginner' check (skill_level in ('beginner', 'intermediate', 'expert')),
  status public.job_status not null default 'draft',
  payment_per_unit_paise bigint not null check (payment_per_unit_paise >= 0),
  payment_unit text not null default 'piece',
  minimum_quantity numeric(14,3) not null default 1 check (minimum_quantity > 0),
  available_positions integer check (available_positions is null or available_positions >= 0),
  location_text text,
  service_area extensions.geography(MultiPolygon, 4326),
  description text,
  requirements jsonb not null default '{}'::jsonb,
  training jsonb not null default '{}'::jsonb,
  published_at timestamptz,
  closes_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);
create index job_opportunities_feed_idx on public.job_opportunities (status, category, published_at desc);
create index job_opportunities_area_gix on public.job_opportunities using gist (service_area);

create table public.job_applications (
  id uuid primary key default gen_random_uuid(),
  legacy_mongo_id varchar(24) unique,
  opportunity_id uuid not null references public.job_opportunities(id),
  applicant_id uuid not null references public.app_users(id),
  status public.job_application_status not null default 'pending',
  profile_snapshot jsonb not null,
  identity_document_ref text,
  reviewed_by uuid references public.app_users(id),
  reviewed_at timestamptz,
  review_note text,
  applied_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (opportunity_id, applicant_id)
);
create index job_applications_applicant_status_idx on public.job_applications (applicant_id, status, applied_at desc);
create index job_applications_opportunity_status_idx on public.job_applications (opportunity_id, status, applied_at);

create table public.job_assignments (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.job_applications(id),
  hub_id uuid references public.hubs(id),
  status public.job_assignment_status not null default 'assigned',
  assigned_quantity numeric(14,3) not null check (assigned_quantity > 0),
  completed_quantity numeric(14,3) not null default 0 check (completed_quantity >= 0),
  accepted_quantity numeric(14,3) not null default 0 check (accepted_quantity >= 0),
  rejected_quantity numeric(14,3) not null default 0 check (rejected_quantity >= 0),
  payment_per_unit_paise bigint not null check (payment_per_unit_paise >= 0),
  earned_paise bigint not null default 0 check (earned_paise >= 0),
  due_at timestamptz,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  paid_ledger_transaction_id uuid references public.ledger_transactions(id),
  version bigint not null default 0,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check (completed_quantity <= assigned_quantity),
  check (accepted_quantity + rejected_quantity <= completed_quantity)
);
create index job_assignments_status_due_idx on public.job_assignments (status, due_at);

create table public.job_assignment_events (
  id bigint generated always as identity primary key,
  assignment_id uuid not null references public.job_assignments(id) on delete cascade,
  from_status public.job_assignment_status,
  to_status public.job_assignment_status not null,
  actor_id uuid references public.app_users(id),
  quantity_snapshot jsonb not null default '{}'::jsonb,
  note text,
  occurred_at timestamptz not null default timezone('utc', now())
);
create index job_assignment_events_timeline_idx on public.job_assignment_events (assignment_id, occurred_at);

-- Bachat: merchant attribution and cashback lifecycle, without scraping retailer sites.
create table public.affiliate_merchants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  logo_url text,
  status public.content_status not null default 'draft',
  attribution_window_hours integer not null default 168 check (attribution_window_hours between 1 and 2160),
  terms_url text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table public.affiliate_offers (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.affiliate_merchants(id),
  external_offer_id text,
  title text not null,
  destination_url text not null,
  status public.content_status not null default 'draft',
  cashback_type text not null check (cashback_type in ('flat', 'percentage', 'variable')),
  cashback_value numeric(12,4) check (cashback_value is null or cashback_value >= 0),
  max_cashback_paise bigint check (max_cashback_paise is null or max_cashback_paise >= 0),
  terms text,
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique nulls not distinct (merchant_id, external_offer_id)
);
create index affiliate_offers_feed_idx on public.affiliate_offers (status, starts_at, ends_at);

create table public.affiliate_clicks (
  id uuid primary key default gen_random_uuid(),
  attribution_token uuid not null default gen_random_uuid() unique,
  user_id uuid references public.app_users(id),
  offer_id uuid not null references public.affiliate_offers(id),
  device_hash text,
  referrer text,
  clicked_at timestamptz not null default timezone('utc', now()),
  expires_at timestamptz not null,
  last_redirected_at timestamptz
);
create index affiliate_clicks_user_created_idx on public.affiliate_clicks (user_id, clicked_at desc);

create table public.cashback_claims (
  id uuid primary key default gen_random_uuid(),
  click_id uuid references public.affiliate_clicks(id),
  user_id uuid not null references public.app_users(id),
  merchant_id uuid not null references public.affiliate_merchants(id),
  external_order_id_hash text not null,
  status public.cashback_status not null default 'tracked',
  purchase_amount_paise bigint check (purchase_amount_paise is null or purchase_amount_paise >= 0),
  cashback_amount_paise bigint check (cashback_amount_paise is null or cashback_amount_paise >= 0),
  merchant_evidence jsonb not null default '{}'::jsonb,
  available_at timestamptz,
  paid_ledger_transaction_id uuid references public.ledger_transactions(id),
  tracked_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (merchant_id, external_order_id_hash)
);
create index cashback_claims_user_status_idx on public.cashback_claims (user_id, status, tracked_at desc);

create trigger study_courses_updated_at before update on public.study_courses
for each row execute function public.set_updated_at();
create trigger study_lessons_updated_at before update on public.study_lessons
for each row execute function public.set_updated_at();
create trigger study_progress_updated_at before update on public.study_progress
for each row execute function public.set_updated_at();
create trigger job_opportunities_updated_at before update on public.job_opportunities
for each row execute function public.set_updated_at();
create trigger job_applications_updated_at before update on public.job_applications
for each row execute function public.set_updated_at();
create trigger job_assignments_updated_at before update on public.job_assignments
for each row execute function public.set_updated_at();
create trigger affiliate_merchants_updated_at before update on public.affiliate_merchants
for each row execute function public.set_updated_at();
create trigger affiliate_offers_updated_at before update on public.affiliate_offers
for each row execute function public.set_updated_at();
create trigger cashback_claims_updated_at before update on public.cashback_claims
for each row execute function public.set_updated_at();

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'study_courses', 'study_lessons', 'study_enrollments', 'study_progress',
    'job_opportunities', 'job_applications', 'job_assignments', 'job_assignment_events',
    'affiliate_merchants', 'affiliate_offers', 'affiliate_clicks', 'cashback_claims'
  ]
  loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from anon, authenticated', table_name);
  end loop;
end;
$$;

commit;
