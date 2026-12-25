-- Schultz Storage admin dashboard: tables, constraints and indexes.
-- Apply in order with the Supabase SQL editor or `supabase db push`.
-- All money is stored as integer cents. All timestamps are UTC.

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
create table if not exists public.storage_categories (
  id text primary key,
  name text not null,
  slug text not null unique,
  description text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.unit_types (
  id text primary key,
  category_id text not null references public.storage_categories(id) on update cascade,
  name text not null,
  dims text not null,
  width_ft numeric(6, 1),
  depths_ft integer[] not null default '{}',
  area_label text,
  contents text,
  specs jsonb not null default '[]'::jsonb,
  fit text,
  photo_src text,
  photo_alt text,
  is_open boolean not null default false,
  default_monthly_price_cents integer check (default_monthly_price_cents is null or default_monthly_price_cents >= 0),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.storage_units (
  id uuid primary key default gen_random_uuid(),
  unit_number text not null,
  category_id text not null references public.storage_categories(id) on update cascade,
  unit_type_id text not null references public.unit_types(id) on update cascade,
  exact_size text,
  width_ft numeric(6, 1),
  depth_ft numeric(6, 1),
  monthly_price_cents integer check (monthly_price_cents is null or monthly_price_cents >= 0),
  status text not null default 'available' check (status in ('available', 'reserved', 'occupied', 'maintenance', 'archived')),
  notes text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists storage_units_unit_number_key on public.storage_units (lower(unit_number));
create index if not exists storage_units_type_idx on public.storage_units (unit_type_id);
create index if not exists storage_units_status_idx on public.storage_units (status);

-- ---------------------------------------------------------------------------
-- Customers, reservations, rentals
-- ---------------------------------------------------------------------------
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text,
  phone text,
  notes text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customers_contact_required check (email is not null or phone is not null)
);
create unique index if not exists customers_email_key on public.customers (lower(email)) where email is not null and archived_at is null;
create unique index if not exists customers_phone_key on public.customers (phone) where phone is not null and archived_at is null;
create index if not exists customers_name_idx on public.customers (lower(full_name));

create table if not exists public.reservations (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default ('R-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  customer_id uuid not null references public.customers(id) on delete restrict,
  kind text not null default 'reservation' check (kind in ('reservation', 'inquiry', 'waitlist')),
  requested_category_id text references public.storage_categories(id) on update cascade,
  requested_unit_type_id text references public.unit_types(id) on update cascade,
  requested_size text,
  preferred_move_in_date date,
  message text,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'waitlisted', 'completed', 'canceled')),
  assigned_unit_id uuid references public.storage_units(id) on delete restrict,
  hold_expires_at timestamptz,
  source text not null default 'website',
  admin_notes text,
  cancellation_reason text,
  completed_at timestamptz,
  canceled_at timestamptz,
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint reservations_assigned_needs_confirmed check (assigned_unit_id is null or status in ('confirmed', 'completed', 'canceled'))
);
create unique index if not exists reservations_one_confirmed_per_unit on public.reservations (assigned_unit_id) where status = 'confirmed';
create index if not exists reservations_status_idx on public.reservations (status);
create index if not exists reservations_customer_idx on public.reservations (customer_id);
create index if not exists reservations_created_idx on public.reservations (created_at desc);

create table if not exists public.rentals (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete restrict,
  unit_id uuid not null references public.storage_units(id) on delete restrict,
  reservation_id uuid unique references public.reservations(id) on delete restrict,
  move_in_date date not null default current_date,
  move_out_date date,
  monthly_rate_cents integer not null check (monthly_rate_cents >= 0),
  status text not null default 'active' check (status in ('active', 'ended', 'canceled')),
  notes text,
  archived_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists rentals_one_active_per_unit on public.rentals (unit_id) where status = 'active';
create index if not exists rentals_customer_idx on public.rentals (customer_id);
create index if not exists rentals_status_idx on public.rentals (status);

-- ---------------------------------------------------------------------------
-- Supporting business tables
-- ---------------------------------------------------------------------------
create table if not exists public.waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete restrict,
  unit_type_id text references public.unit_types(id) on update cascade,
  requested_size text,
  desired_date date,
  status text not null default 'waiting' check (status in ('waiting', 'contacted', 'converted', 'expired', 'canceled')),
  reservation_id uuid references public.reservations(id) on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists waitlist_status_idx on public.waitlist_entries (status);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  rental_id uuid not null references public.rentals(id) on delete restrict,
  amount_cents integer not null check (amount_cents > 0),
  paid_on date not null default current_date,
  method text not null default 'other' check (method in ('cash', 'check', 'card', 'ach', 'other')),
  reference text,
  status text not null default 'verified' check (status in ('verified', 'void')),
  verified_by uuid,
  verified_at timestamptz not null default now(),
  voided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists payments_rental_idx on public.payments (rental_id);
create index if not exists payments_paid_on_idx on public.payments (paid_on);

create table if not exists public.business_settings (
  id boolean primary key default true check (id),
  business_name text not null default 'Schultz Storage',
  street text not null default '6630 FM 359',
  city_line text not null default 'Richmond, TX 77406',
  phone text not null default '281-415-6398',
  email text not null default 'schultzstorage@outlook.com',
  hours text not null default 'Gate access 24 hours a day, every day',
  announcement text,
  announcement_active boolean not null default false,
  announcement_starts_at timestamptz,
  announcement_ends_at timestamptz,
  hold_days integer not null default 3 check (hold_days between 1 and 30),
  low_availability_threshold integer not null default 2 check (low_availability_threshold between 0 and 100),
  waitlist_enabled boolean not null default true,
  public_pricing_enabled boolean not null default true,
  notify_new_reservations boolean not null default true,
  notify_waitlist boolean not null default true,
  notify_low_availability boolean not null default true,
  notify_move_in_reminders boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('reservation', 'waitlist', 'low_availability', 'move_in', 'payment', 'system')),
  title text not null,
  body text,
  link text,
  read_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists notifications_unread_idx on public.notifications (created_at desc) where read_at is null;

create table if not exists public.audit_logs (
  id bigserial primary key,
  actor_admin_id uuid,
  actor_label text,
  action text not null,
  entity_type text,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_created_idx on public.audit_logs (created_at desc);

-- Safe, PII-free table. This is the ONLY table readable by public visitors.
create table if not exists public.public_availability (
  id text primary key,
  category_id text not null,
  category_slug text not null,
  category_name text not null,
  category_sort integer not null default 0,
  unit_type_id text not null,
  name text not null,
  dims text not null,
  area_label text,
  contents text,
  specs jsonb not null default '[]'::jsonb,
  fit text,
  photo_src text,
  photo_alt text,
  is_open boolean not null default false,
  sort_order integer not null default 0,
  available_count integer not null default 0,
  total_count integer not null default 0,
  monthly_price_from_cents integer,
  status text not null default 'call' check (status in ('available', 'limited', 'waitlist', 'call')),
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.analytics_events (
  id bigserial primary key,
  event text not null check (event in ('page_view', 'listing_view', 'reservation_submit', 'reservation_confirmed')),
  path text,
  listing_id text,
  referrer_host text,
  visitor_hash text,
  created_at timestamptz not null default now()
);
create index if not exists analytics_events_created_idx on public.analytics_events (created_at);
create index if not exists analytics_events_event_idx on public.analytics_events (event, created_at);

-- ---------------------------------------------------------------------------
-- Server-only administration and security tables
-- ---------------------------------------------------------------------------
create table if not exists public.admin_users (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  email text not null,
  display_name text not null default 'Owner',
  is_active boolean not null default true,
  mfa_enrolled boolean not null default false,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admin_users_email_lower check (email = lower(email))
);
create unique index if not exists admin_users_email_key on public.admin_users (email);

create table if not exists public.admin_usernames (
  username text primary key check (username = lower(username) and username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  admin_user_id uuid not null references public.admin_users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.enrollment_tokens (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references public.admin_users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.admin_sessions (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references public.admin_users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  idle_minutes integer not null default 30 check (idle_minutes between 1 and 1440),
  idle_expires_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  ip_hash text,
  user_agent text
);
create index if not exists admin_sessions_admin_idx on public.admin_sessions (admin_user_id);

create table if not exists public.admin_recovery_codes (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references public.admin_users(id) on delete cascade,
  code_hash text not null unique,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists admin_recovery_codes_admin_idx on public.admin_recovery_codes (admin_user_id);

create table if not exists public.auth_rate_limits (
  bucket_key text primary key,
  action text not null,
  attempts integer not null default 0,
  window_started_at timestamptz not null default now(),
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

-- Keep updated_at honest on directly edited tables.
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists storage_units_touch on public.storage_units;
create trigger storage_units_touch before update on public.storage_units for each row execute function public.touch_updated_at();
drop trigger if exists unit_types_touch on public.unit_types;
create trigger unit_types_touch before update on public.unit_types for each row execute function public.touch_updated_at();
drop trigger if exists customers_touch on public.customers;
create trigger customers_touch before update on public.customers for each row execute function public.touch_updated_at();
drop trigger if exists waitlist_touch on public.waitlist_entries;
create trigger waitlist_touch before update on public.waitlist_entries for each row execute function public.touch_updated_at();
drop trigger if exists rentals_touch on public.rentals;
create trigger rentals_touch before update on public.rentals for each row execute function public.touch_updated_at();
drop trigger if exists settings_touch on public.business_settings;
create trigger settings_touch before update on public.business_settings for each row execute function public.touch_updated_at();

-- Default owner settings row (no inventory and no prices are seeded).
insert into public.business_settings (id) values (true) on conflict (id) do nothing;
