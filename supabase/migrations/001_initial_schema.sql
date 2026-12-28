-- Synthetic field-service intake schema for agentic-intake-mcp.
-- Apply with the Supabase SQL editor or `supabase db push`.

create extension if not exists pgcrypto;

create table if not exists public.intake_requests (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('rest', 'mcp')),
  status text not null check (status in ('received', 'quoted', 'checkout_pending', 'paid', 'cancelled')),
  customer_name text not null,
  customer_email text not null,
  customer_phone text,
  service_type text not null check (
    service_type in (
      'hvac_maintenance',
      'plumbing_repair',
      'electrical_inspection',
      'equipment_install',
      'emergency_dispatch'
    )
  ),
  site_address text not null,
  description text not null,
  natural_language text,
  priority text not null check (priority in ('low', 'normal', 'high', 'emergency')),
  preferred_window text,
  quote_amount_cents integer not null check (quote_amount_cents >= 0),
  currency text not null default 'usd',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.checkout_sessions (
  id uuid primary key default gen_random_uuid(),
  intake_id uuid not null references public.intake_requests (id) on delete cascade,
  stripe_session_id text not null unique,
  status text not null check (status in ('open', 'complete', 'expired', 'cancelled')),
  amount_cents integer not null check (amount_cents >= 0),
  currency text not null default 'usd',
  checkout_url text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.idempotency_keys (
  scope text not null check (scope in ('intakes', 'checkout')),
  key text not null,
  request_hash text not null,
  response_status integer not null,
  response_body jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (scope, key)
);

create table if not exists public.webhook_events (
  id text primary key,
  type text not null,
  payload jsonb not null,
  processed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists intake_requests_status_created_at_idx
  on public.intake_requests (status, created_at desc);

create index if not exists intake_requests_customer_email_idx
  on public.intake_requests (customer_email);

create index if not exists checkout_sessions_intake_id_idx
  on public.checkout_sessions (intake_id);

create index if not exists checkout_sessions_status_idx
  on public.checkout_sessions (status);

create index if not exists idempotency_keys_expires_at_idx
  on public.idempotency_keys (expires_at);

create index if not exists webhook_events_type_created_at_idx
  on public.webhook_events (type, created_at desc);

alter table public.intake_requests enable row level security;
alter table public.checkout_sessions enable row level security;
alter table public.idempotency_keys enable row level security;
alter table public.webhook_events enable row level security;

-- Browser and anon clients have no direct table access. The Worker uses the
-- service role key, which bypasses RLS. These policies keep the intent explicit
-- if a future role is granted table privileges.
create policy intake_requests_service_role_all
  on public.intake_requests
  for all
  to service_role
  using (true)
  with check (true);

create policy checkout_sessions_service_role_all
  on public.checkout_sessions
  for all
  to service_role
  using (true)
  with check (true);

create policy idempotency_keys_service_role_all
  on public.idempotency_keys
  for all
  to service_role
  using (true)
  with check (true);

create policy webhook_events_service_role_all
  on public.webhook_events
  for all
  to service_role
  using (true)
  with check (true);

revoke all on table public.intake_requests from anon, authenticated;
revoke all on table public.checkout_sessions from anon, authenticated;
revoke all on table public.idempotency_keys from anon, authenticated;
revoke all on table public.webhook_events from anon, authenticated;

grant all on table public.intake_requests to service_role;
grant all on table public.checkout_sessions to service_role;
grant all on table public.idempotency_keys to service_role;
grant all on table public.webhook_events to service_role;
