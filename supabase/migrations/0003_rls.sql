-- Schultz Storage: Row Level Security and privilege lockdown.
-- Default posture: anon/authenticated can read ONLY public.public_availability.
-- Every other table and every function is server-only (service_role).

alter table public.storage_categories enable row level security;
alter table public.unit_types enable row level security;
alter table public.storage_units enable row level security;
alter table public.customers enable row level security;
alter table public.reservations enable row level security;
alter table public.rentals enable row level security;
alter table public.waitlist_entries enable row level security;
alter table public.payments enable row level security;
alter table public.business_settings enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;
alter table public.public_availability enable row level security;
alter table public.analytics_events enable row level security;
alter table public.admin_users enable row level security;
alter table public.admin_usernames enable row level security;
alter table public.enrollment_tokens enable row level security;
alter table public.admin_sessions enable row level security;
alter table public.admin_recovery_codes enable row level security;
alter table public.auth_rate_limits enable row level security;

-- There are intentionally no policies on private tables: RLS denies every
-- direct anon/authenticated read and write. The only public policy is below.
drop policy if exists "public read safe availability" on public.public_availability;
create policy "public read safe availability" on public.public_availability
  for select to anon, authenticated using (true);

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke create on schema public from public, anon, authenticated;
grant select on table public.public_availability to anon, authenticated;

-- Server-only role keeps full access. RLS remains enabled (service_role bypasses
-- RLS in Supabase; the API enforces session + MFA before using this role).
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- Functions are executable only by service_role.
revoke execute on function public.touch_updated_at() from public, anon, authenticated;
revoke execute on function public.refresh_public_availability() from public, anon, authenticated;
revoke execute on function public.availability_changed() from public, anon, authenticated;
revoke execute on function public.submit_reservation(jsonb) from public, anon, authenticated;
revoke execute on function public.admin_approve_reservation(uuid, uuid, uuid, integer) from public, anon, authenticated;
revoke execute on function public.admin_assign_unit(uuid, uuid, uuid, integer) from public, anon, authenticated;
revoke execute on function public.admin_cancel_reservation(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.admin_convert_reservation(uuid, uuid, date, integer, text) from public, anon, authenticated;
revoke execute on function public.admin_end_rental(uuid, uuid, date, text, text) from public, anon, authenticated;
revoke execute on function public.admin_expire_holds() from public, anon, authenticated;
revoke execute on function public.admin_generate_alerts() from public, anon, authenticated;
revoke execute on function public.auth_rate_limit_hit(text, text, integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.auth_rate_limit_reset(text, text) from public, anon, authenticated;
revoke execute on function public.admin_provision_owner(text, text, text, timestamptz, text) from public, anon, authenticated;
revoke execute on function public.admin_consume_enrollment_token(text, text) from public, anon, authenticated;
revoke execute on function public.admin_link_auth_user(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.admin_set_mfa_enrolled(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.admin_create_session(uuid, text, integer, integer, text, text) from public, anon, authenticated;
revoke execute on function public.admin_get_session(text) from public, anon, authenticated;
revoke execute on function public.admin_revoke_session(text) from public, anon, authenticated;
revoke execute on function public.admin_revoke_all_sessions(uuid, text) from public, anon, authenticated;
revoke execute on function public.admin_replace_recovery_codes(uuid, text[]) from public, anon, authenticated;
revoke execute on function public.admin_consume_recovery_code(uuid, text) from public, anon, authenticated;

grant execute on function public.refresh_public_availability() to service_role;
grant execute on function public.submit_reservation(jsonb) to service_role;
grant execute on function public.admin_approve_reservation(uuid, uuid, uuid, integer) to service_role;
grant execute on function public.admin_assign_unit(uuid, uuid, uuid, integer) to service_role;
grant execute on function public.admin_cancel_reservation(uuid, uuid, text) to service_role;
grant execute on function public.admin_convert_reservation(uuid, uuid, date, integer, text) to service_role;
grant execute on function public.admin_end_rental(uuid, uuid, date, text, text) to service_role;
grant execute on function public.admin_expire_holds() to service_role;
grant execute on function public.admin_generate_alerts() to service_role;
grant execute on function public.auth_rate_limit_hit(text, text, integer, integer, integer) to service_role;
grant execute on function public.auth_rate_limit_reset(text, text) to service_role;
grant execute on function public.admin_provision_owner(text, text, text, timestamptz, text) to service_role;
grant execute on function public.admin_consume_enrollment_token(text, text) to service_role;
grant execute on function public.admin_link_auth_user(uuid, uuid) to service_role;
grant execute on function public.admin_set_mfa_enrolled(uuid, boolean) to service_role;
grant execute on function public.admin_create_session(uuid, text, integer, integer, text, text) to service_role;
grant execute on function public.admin_get_session(text) to service_role;
grant execute on function public.admin_revoke_session(text) to service_role;
grant execute on function public.admin_revoke_all_sessions(uuid, text) to service_role;
grant execute on function public.admin_replace_recovery_codes(uuid, text[]) to service_role;
grant execute on function public.admin_consume_recovery_code(uuid, text) to service_role;

-- Realtime: publish only the safe availability projection.
alter table public.public_availability replica identity full;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.public_availability;
    exception when duplicate_object then
      null;
    end;
  end if;
end $$;
