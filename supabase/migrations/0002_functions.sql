-- Schultz Storage: transactional business operations and server-only helpers.
-- Every function here is SECURITY DEFINER with a fixed search_path. Execute is
-- revoked from PUBLIC/anon/authenticated in 0003_rls.sql and granted only to service_role.

-- ---------------------------------------------------------------------------
-- Public availability projection
-- ---------------------------------------------------------------------------
create or replace function public.refresh_public_availability()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_waitlist boolean;
  v_threshold integer;
  v_pricing boolean;
begin
  select waitlist_enabled, low_availability_threshold, public_pricing_enabled
    into v_waitlist, v_threshold, v_pricing
    from public.business_settings where id = true;

  v_waitlist := coalesce(v_waitlist, true);
  v_threshold := coalesce(v_threshold, 2);
  v_pricing := coalesce(v_pricing, true);

  delete from public.public_availability;

  insert into public.public_availability (
    id, category_id, category_slug, category_name, category_sort,
    unit_type_id, name, dims, area_label, contents, specs, fit, photo_src, photo_alt,
    is_open, sort_order, available_count, total_count, monthly_price_from_cents,
    status, is_active, updated_at
  )
  select
    t.id, c.id, c.slug, c.name, c.sort_order,
    t.id, t.name, t.dims, t.area_label, t.contents, t.specs, t.fit, t.photo_src, t.photo_alt,
    t.is_open, t.sort_order,
    coalesce(a.available_count, 0)::int,
    coalesce(a.total_count, 0)::int,
    case when v_pricing then coalesce(a.min_price, t.default_monthly_price_cents) else null end,
    case
      when not (t.is_active and c.is_active) then 'call'
      when coalesce(a.total_count, 0) = 0 then 'call'
      when coalesce(a.available_count, 0) = 0 then case when v_waitlist then 'waitlist' else 'call' end
      when coalesce(a.available_count, 0) <= v_threshold then 'limited'
      else 'available'
    end,
    (t.is_active and c.is_active),
    now()
  from public.unit_types t
  join public.storage_categories c on c.id = t.category_id
  left join lateral (
    select
      count(*) filter (where u.status = 'available') as available_count,
      count(*) as total_count,
      min(u.monthly_price_cents) filter (where u.status = 'available') as min_price
    from public.storage_units u
    where u.unit_type_id = t.id and u.archived_at is null and u.status <> 'archived'
  ) a on true;
end $$;

create or replace function public.availability_changed()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.refresh_public_availability();
  return null;
end $$;

drop trigger if exists storage_units_availability on public.storage_units;
create trigger storage_units_availability
  after insert or update or delete on public.storage_units
  for each statement execute function public.availability_changed();

drop trigger if exists unit_types_availability on public.unit_types;
create trigger unit_types_availability
  after insert or update or delete on public.unit_types
  for each statement execute function public.availability_changed();

drop trigger if exists categories_availability on public.storage_categories;
create trigger categories_availability
  after update or delete on public.storage_categories
  for each statement execute function public.availability_changed();

drop trigger if exists settings_availability on public.business_settings;
create trigger settings_availability
  after insert or update on public.business_settings
  for each row execute function public.availability_changed();

-- ---------------------------------------------------------------------------
-- Public reservation submission (called by the server after rate limiting/validation)
-- ---------------------------------------------------------------------------
create or replace function public.submit_reservation(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_idem text := nullif(trim(coalesce(p_payload->>'idempotencyKey', '')), '');
  v_name text := trim(coalesce(p_payload->>'fullName', ''));
  v_email text := nullif(lower(trim(coalesce(p_payload->>'email', ''))), '');
  v_phone text := nullif(regexp_replace(coalesce(p_payload->>'phone', ''), '[^0-9]', '', 'g'), '');
  v_type_id text := nullif(trim(coalesce(p_payload->>'unitTypeId', '')), '');
  v_size text := nullif(trim(coalesce(p_payload->>'requestedSize', '')), '');
  v_date date;
  v_message text := nullif(trim(coalesce(p_payload->>'message', '')), '');
  v_source text := coalesce(nullif(trim(coalesce(p_payload->>'source', '')), ''), 'website');
  v_existing public.reservations%rowtype;
  v_type public.public_availability%rowtype;
  v_customer_id uuid;
  v_kind text := 'inquiry';
  v_status text := 'pending';
  v_res public.reservations%rowtype;
  v_notify boolean;
  v_ref text;
begin
  if length(v_name) < 2 then raise exception 'invalid_name'; end if;
  if v_email is null and (v_phone is null or length(v_phone) < 10) then raise exception 'contact_required'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid_email'; end if;

  if nullif(trim(coalesce(p_payload->>'preferredMoveInDate', '')), '') is not null then
    begin
      v_date := (p_payload->>'preferredMoveInDate')::date;
    exception when others then
      raise exception 'invalid_move_in_date';
    end;
  end if;

  if v_idem is not null then
    select * into v_existing from public.reservations where idempotency_key = v_idem;
    if found then
      return jsonb_build_object('id', v_existing.id, 'reference', v_existing.reference, 'status', v_existing.status,
                                'kind', v_existing.kind, 'createdAt', v_existing.created_at, 'replayed', true);
    end if;
  end if;

  -- Serialize customer matching for the same contact so duplicate customers are not created.
  perform pg_advisory_xact_lock(hashtext('customer:' || coalesce(v_email, v_phone)));

  if v_type_id is not null then
    perform public.refresh_public_availability();
    select * into v_type from public.public_availability where unit_type_id = v_type_id;
    if found then
      if not v_type.is_active then
        v_type_id := null;
      elsif v_type.status in ('available', 'limited') then
        v_kind := 'reservation'; v_status := 'pending';
      elsif v_type.status = 'waitlist' then
        v_kind := 'waitlist'; v_status := 'waitlisted';
      else
        v_kind := 'inquiry'; v_status := 'pending';
      end if;
    else
      v_type_id := null;
    end if;
  end if;

  select id into v_customer_id from public.customers
   where archived_at is null and ((v_email is not null and lower(email) = v_email) or (v_phone is not null and phone = v_phone))
   order by (v_email is not null and lower(email) = v_email) desc nulls last, created_at
   limit 1;

  if v_customer_id is null then
    insert into public.customers (full_name, email, phone, notes)
    values (v_name, v_email, v_phone, null)
    returning id into v_customer_id;
  else
    update public.customers
       set email = coalesce(email, v_email),
           phone = coalesce(phone, v_phone),
           full_name = case when length(trim(full_name)) < 2 then v_name else full_name end
     where id = v_customer_id;
  end if;

  insert into public.reservations (
    customer_id, kind, requested_category_id, requested_unit_type_id, requested_size,
    preferred_move_in_date, message, status, source, idempotency_key
  ) values (
    v_customer_id, v_kind, v_type.category_id, case when v_type_id is not null then v_type.unit_type_id else null end, coalesce(v_size, v_type.dims),
    v_date, v_message, v_status, left(v_source, 40), v_idem
  )
  on conflict (idempotency_key) do nothing
  returning * into v_res;

  if not found and v_idem is not null then
    select * into v_res from public.reservations where idempotency_key = v_idem;
    return jsonb_build_object('id', v_res.id, 'reference', v_res.reference, 'status', v_res.status,
                              'kind', v_res.kind, 'createdAt', v_res.created_at, 'replayed', true);
  end if;

  if v_kind = 'waitlist' then
    insert into public.waitlist_entries (customer_id, unit_type_id, requested_size, desired_date, status, reservation_id)
    values (v_customer_id, v_type_id, coalesce(v_size, v_type.dims), v_date, 'waiting', v_res.id);
  end if;

  select notify_new_reservations or notify_waitlist into v_notify from public.business_settings where id = true;
  if coalesce(v_notify, true) and ((v_kind = 'waitlist' and (select notify_waitlist from public.business_settings where id = true))
      or (v_kind <> 'waitlist' and (select notify_new_reservations from public.business_settings where id = true))) then
    insert into public.notifications (type, title, body, link, metadata)
    values (
      case when v_kind = 'waitlist' then 'waitlist' else 'reservation' end,
      case when v_kind = 'waitlist' then 'New waitlist request' else 'New reservation request' end,
      v_name || ' asked about ' || coalesce(v_type.name || ', ' || v_type.dims, v_res.requested_size, 'storage availability') || ' (' || v_res.reference || ').',
      '/admin/reservations?open=' || v_res.id::text,
      jsonb_build_object('reservation_id', v_res.id, 'reference', v_res.reference)
    );
  end if;

  insert into public.audit_logs (actor_label, action, entity_type, entity_id, metadata)
  values ('public', 'reservation.submitted', 'reservation', v_res.id::text,
          jsonb_build_object('reference', v_res.reference, 'kind', v_kind));

  insert into public.analytics_events (event, path, listing_id, referrer_host, visitor_hash)
  values ('reservation_submit', '/api/public/reservations', v_type_id, null, null);

  return jsonb_build_object('id', v_res.id, 'reference', v_res.reference, 'status', v_res.status,
                            'kind', v_res.kind, 'createdAt', v_res.created_at, 'replayed', false);
end $$;

-- ---------------------------------------------------------------------------
-- Admin reservation operations
-- ---------------------------------------------------------------------------
create or replace function public.admin_approve_reservation(
  p_actor uuid, p_reservation_id uuid, p_unit_id uuid, p_hold_days integer default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_res public.reservations%rowtype;
  v_unit public.storage_units%rowtype;
  v_unit_id uuid;
  v_hold integer;
  v_customer_name text;
begin
  select * into v_res from public.reservations where id = p_reservation_id for update;
  if not found then raise exception 'reservation_not_found'; end if;
  if v_res.status not in ('pending', 'waitlisted') then raise exception 'invalid_status'; end if;

  v_unit_id := coalesce(p_unit_id, v_res.assigned_unit_id);
  if v_unit_id is null then raise exception 'unit_required'; end if;

  select coalesce(p_hold_days, hold_days) into v_hold from public.business_settings where id = true;
  v_hold := coalesce(v_hold, 3);

  select * into v_unit from public.storage_units where id = v_unit_id for update;
  if not found then raise exception 'unit_not_found'; end if;
  if v_unit.archived_at is not null or v_unit.status <> 'available' then raise exception 'unit_not_available'; end if;
  if exists (select 1 from public.rentals where unit_id = v_unit_id and status = 'active') then raise exception 'unit_not_available'; end if;
  if exists (select 1 from public.reservations where assigned_unit_id = v_unit_id and status = 'confirmed' and id <> v_res.id) then raise exception 'unit_not_available'; end if;

  update public.reservations
     set status = 'confirmed', assigned_unit_id = v_unit_id,
         hold_expires_at = now() + make_interval(days => v_hold),
         canceled_at = null, cancellation_reason = null
   where id = v_res.id returning * into v_res;

  update public.storage_units set status = 'reserved' where id = v_unit_id;
  update public.waitlist_entries set status = 'converted'
   where reservation_id = v_res.id and status in ('waiting', 'contacted');

  select full_name into v_customer_name from public.customers where id = v_res.customer_id;
  insert into public.audit_logs (actor_admin_id, actor_label, action, entity_type, entity_id, metadata)
  values (p_actor, 'admin', 'reservation.approved', 'reservation', v_res.id::text,
          jsonb_build_object('unit_id', v_unit_id, 'unit_number', v_unit.unit_number, 'hold_days', v_hold, 'reference', v_res.reference));
  insert into public.notifications (type, title, body, link, metadata)
  values ('reservation', 'Reservation confirmed', v_customer_name || ' is confirmed for unit ' || v_unit.unit_number || '. Hold expires ' || to_char(v_res.hold_expires_at, 'Mon DD, YYYY') || '.',
          '/admin/reservations?open=' || v_res.id::text, jsonb_build_object('reservation_id', v_res.id));

  return to_jsonb(v_res);
end $$;

create or replace function public.admin_assign_unit(
  p_actor uuid, p_reservation_id uuid, p_unit_id uuid, p_hold_days integer default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_res public.reservations%rowtype;
  v_unit public.storage_units%rowtype;
  v_old public.storage_units%rowtype;
  v_hold integer;
begin
  select * into v_res from public.reservations where id = p_reservation_id for update;
  if not found then raise exception 'reservation_not_found'; end if;
  if v_res.status <> 'confirmed' then raise exception 'invalid_status'; end if;
  if v_res.assigned_unit_id = p_unit_id then return to_jsonb(v_res); end if;

  perform 1 from public.storage_units
   where id = any(array(select x from unnest(array[v_res.assigned_unit_id, p_unit_id]) as x where x is not null))
   order by id for update;

  select * into v_unit from public.storage_units where id = p_unit_id;
  if not found then raise exception 'unit_not_found'; end if;
  if v_unit.archived_at is not null or v_unit.status <> 'available' then raise exception 'unit_not_available'; end if;
  if exists (select 1 from public.rentals where unit_id = p_unit_id and status = 'active') then raise exception 'unit_not_available'; end if;
  if exists (select 1 from public.reservations where assigned_unit_id = p_unit_id and status = 'confirmed' and id <> v_res.id) then raise exception 'unit_not_available'; end if;

  if v_res.assigned_unit_id is not null then
    select * into v_old from public.storage_units where id = v_res.assigned_unit_id;
    if found and v_old.status = 'reserved' and v_old.archived_at is null
       and not exists (select 1 from public.rentals where unit_id = v_old.id and status = 'active') then
      update public.storage_units set status = 'available' where id = v_old.id;
    end if;
  end if;

  select coalesce(p_hold_days, hold_days) into v_hold from public.business_settings where id = true;
  update public.reservations
     set assigned_unit_id = p_unit_id,
         hold_expires_at = now() + make_interval(days => coalesce(v_hold, 3))
   where id = v_res.id returning * into v_res;
  update public.storage_units set status = 'reserved' where id = p_unit_id;

  insert into public.audit_logs (actor_admin_id, actor_label, action, entity_type, entity_id, metadata)
  values (p_actor, 'admin', 'reservation.unit_assigned', 'reservation', v_res.id::text,
          jsonb_build_object('unit_id', p_unit_id, 'unit_number', v_unit.unit_number, 'previous_unit_id', v_old.id));
  return to_jsonb(v_res);
end $$;

create or replace function public.admin_cancel_reservation(
  p_actor uuid, p_reservation_id uuid, p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_res public.reservations%rowtype;
  v_unit public.storage_units%rowtype;
  v_released_unit_id uuid;
begin
  select * into v_res from public.reservations where id = p_reservation_id for update;
  if not found then raise exception 'reservation_not_found'; end if;
  if v_res.status = 'canceled' then return to_jsonb(v_res); end if;
  if v_res.status = 'completed' then raise exception 'completed_cannot_cancel'; end if;

  if v_res.assigned_unit_id is not null then
    select * into v_unit from public.storage_units where id = v_res.assigned_unit_id for update;
  end if;

  update public.reservations
     set status = 'canceled', canceled_at = now(), cancellation_reason = nullif(trim(coalesce(p_reason, '')), ''),
         hold_expires_at = null
   where id = v_res.id returning * into v_res;

  if v_unit.id is not null and v_unit.status = 'reserved' and v_unit.archived_at is null
     and not exists (select 1 from public.rentals where unit_id = v_unit.id and status = 'active') then
    update public.storage_units set status = 'available' where id = v_unit.id;
    v_released_unit_id := v_unit.id;
  end if;

  update public.waitlist_entries set status = 'canceled'
   where reservation_id = v_res.id and status in ('waiting', 'contacted');

  insert into public.audit_logs (actor_admin_id, actor_label, action, entity_type, entity_id, metadata)
  values (p_actor, 'admin', 'reservation.canceled', 'reservation', v_res.id::text,
          jsonb_build_object('reference', v_res.reference, 'reason', v_res.cancellation_reason, 'released_unit_id', v_released_unit_id));
  return to_jsonb(v_res);
end $$;

create or replace function public.admin_convert_reservation(
  p_actor uuid, p_reservation_id uuid, p_move_in_date date default null,
  p_monthly_rate_cents integer default null, p_notes text default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_res public.reservations%rowtype;
  v_unit public.storage_units%rowtype;
  v_rental public.rentals%rowtype;
  v_rate integer;
  v_date date;
begin
  select * into v_res from public.reservations where id = p_reservation_id for update;
  if not found then raise exception 'reservation_not_found'; end if;
  if v_res.status <> 'confirmed' or v_res.assigned_unit_id is null then raise exception 'invalid_status'; end if;

  select * into v_unit from public.storage_units where id = v_res.assigned_unit_id for update;
  if not found then raise exception 'unit_not_found'; end if;
  if exists (select 1 from public.rentals where unit_id = v_unit.id and status = 'active') then raise exception 'unit_already_rented'; end if;

  v_date := coalesce(p_move_in_date, current_date);
  v_rate := coalesce(p_monthly_rate_cents, v_unit.monthly_price_cents);
  if v_rate is null then raise exception 'rate_required'; end if;
  if v_rate < 0 then raise exception 'invalid_rate'; end if;

  insert into public.rentals (customer_id, unit_id, reservation_id, move_in_date, monthly_rate_cents, status, notes)
  values (v_res.customer_id, v_unit.id, v_res.id, v_date, v_rate, 'active', nullif(trim(coalesce(p_notes, '')), ''))
  returning * into v_rental;

  update public.reservations
     set status = 'completed', completed_at = now(), hold_expires_at = null
   where id = v_res.id returning * into v_res;
  update public.storage_units set status = 'occupied' where id = v_unit.id;

  insert into public.audit_logs (actor_admin_id, actor_label, action, entity_type, entity_id, metadata)
  values (p_actor, 'admin', 'reservation.converted_to_rental', 'reservation', v_res.id::text,
          jsonb_build_object('rental_id', v_rental.id, 'unit_id', v_unit.id, 'monthly_rate_cents', v_rate, 'move_in_date', v_date));
  insert into public.notifications (type, title, body, link, metadata)
  values ('move_in', 'Move-in recorded', 'Unit ' || v_unit.unit_number || ' is now occupied. Review move-in reminders in Reservations.',
          '/admin/reservations?open=' || v_res.id::text, jsonb_build_object('rental_id', v_rental.id));
  return to_jsonb(v_rental);
end $$;

create or replace function public.admin_end_rental(
  p_actor uuid, p_rental_id uuid, p_move_out_date date default null,
  p_unit_status text default 'available', p_notes text default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_rental public.rentals%rowtype;
  v_unit public.storage_units%rowtype;
  v_new text := coalesce(nullif(p_unit_status, ''), 'available');
begin
  if v_new not in ('available', 'maintenance') then raise exception 'invalid_unit_status'; end if;
  select * into v_rental from public.rentals where id = p_rental_id for update;
  if not found then raise exception 'rental_not_found'; end if;
  if v_rental.status <> 'active' then raise exception 'invalid_status'; end if;

  select * into v_unit from public.storage_units where id = v_rental.unit_id for update;
  if not found then raise exception 'unit_not_found'; end if;

  update public.rentals
     set status = 'ended', move_out_date = coalesce(p_move_out_date, current_date), ended_at = now(),
         notes = coalesce(nullif(trim(coalesce(p_notes, '')), ''), notes)
   where id = v_rental.id returning * into v_rental;
  update public.storage_units set status = v_new where id = v_unit.id and archived_at is null;

  insert into public.audit_logs (actor_admin_id, actor_label, action, entity_type, entity_id, metadata)
  values (p_actor, 'admin', 'rental.ended', 'rental', v_rental.id::text,
          jsonb_build_object('unit_id', v_unit.id, 'unit_number', v_unit.unit_number, 'unit_status', v_new, 'move_out_date', v_rental.move_out_date));
  return to_jsonb(v_rental);
end $$;

create or replace function public.admin_expire_holds()
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_unit_id uuid;
  v_count integer := 0;
  v_unit public.storage_units%rowtype;
begin
  for v_id, v_unit_id in
    select id, assigned_unit_id from public.reservations
     where status = 'confirmed' and hold_expires_at is not null and hold_expires_at < now()
     order by hold_expires_at for update skip locked
  loop
    if exists (select 1 from public.rentals where reservation_id = v_id and status = 'active') then
      continue;
    end if;
    update public.reservations
       set status = 'canceled', canceled_at = now(), cancellation_reason = 'Hold expired', hold_expires_at = null
     where id = v_id;
    if v_unit_id is not null then
      select * into v_unit from public.storage_units where id = v_unit_id for update;
      if found and v_unit.status = 'reserved' and v_unit.archived_at is null
         and not exists (select 1 from public.rentals where unit_id = v_unit_id and status = 'active') then
        update public.storage_units set status = 'available' where id = v_unit_id;
      end if;
    end if;
    insert into public.notifications (type, title, body, link, metadata)
    values ('reservation', 'Reservation hold expired', 'An unclaimed reservation hold expired and its unit is available again.',
            '/admin/reservations?open=' || v_id::text, jsonb_build_object('reservation_id', v_id, 'reason', 'expired'));
    insert into public.audit_logs (actor_label, action, entity_type, entity_id, metadata)
    values ('system', 'reservation.expired', 'reservation', v_id::text, jsonb_build_object('released_unit_id', v_unit_id));
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- Creates in-app alerts for low availability and upcoming move-ins at most once per day per item.
create or replace function public.admin_generate_alerts()
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.notifications (type, title, body, link, metadata)
  select 'low_availability',
         'Low availability: ' || pa.name || ', ' || pa.dims,
         'Only ' || pa.available_count || ' of ' || pa.total_count || ' units are available for this type.',
         '/admin/units?type=' || pa.unit_type_id,
         jsonb_build_object('unit_type_id', pa.unit_type_id, 'available_count', pa.available_count)
  from public.public_availability pa
  join public.business_settings s on s.id = true
  where s.notify_low_availability and pa.is_active and pa.status = 'limited'
    and not exists (
      select 1 from public.notifications n
      where n.type = 'low_availability' and n.metadata->>'unit_type_id' = pa.unit_type_id
        and n.created_at > now() - interval '24 hours'
    );

  insert into public.notifications (type, title, body, link, metadata)
  select 'move_in',
         'Upcoming move-in: ' || c.full_name,
         c.full_name || ' is due to move into unit ' || u.unit_number || ' on ' || to_char(r.preferred_move_in_date, 'Mon DD, YYYY') || '.',
         '/admin/reservations?open=' || r.id::text,
         jsonb_build_object('reservation_id', r.id)
  from public.reservations r
  join public.customers c on c.id = r.customer_id
  join public.storage_units u on u.id = r.assigned_unit_id
  join public.business_settings s on s.id = true
  where s.notify_move_in_reminders and r.status = 'confirmed'
    and r.preferred_move_in_date between current_date and current_date + 3
    and not exists (
      select 1 from public.notifications n
      where n.type = 'move_in' and n.metadata->>'reservation_id' = r.id::text
        and n.created_at > now() - interval '24 hours'
    );
end $$;

-- ---------------------------------------------------------------------------
-- Rate limiting (database-backed and atomic)
-- ---------------------------------------------------------------------------
create or replace function public.auth_rate_limit_hit(
  p_key text, p_action text, p_limit integer, p_window_seconds integer, p_lock_seconds integer
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_bucket text := p_action || ':' || p_key;
  v_row public.auth_rate_limits%rowtype;
  v_now timestamptz := now();
begin
  insert into public.auth_rate_limits (bucket_key, action, attempts, window_started_at)
  values (v_bucket, p_action, 0, v_now)
  on conflict (bucket_key) do nothing;

  select * into v_row from public.auth_rate_limits where bucket_key = v_bucket for update;

  if v_row.locked_until is not null and v_row.locked_until > v_now then
    return jsonb_build_object('allowed', false, 'retry_after', ceil(extract(epoch from (v_row.locked_until - v_now)))::int);
  end if;

  if v_row.window_started_at + make_interval(secs => p_window_seconds) <= v_now then
    update public.auth_rate_limits
       set attempts = 1, window_started_at = v_now, locked_until = null, updated_at = v_now
     where bucket_key = v_bucket;
    return jsonb_build_object('allowed', true, 'retry_after', 0);
  end if;

  if v_row.attempts >= p_limit then
    update public.auth_rate_limits
       set locked_until = v_now + make_interval(secs => p_lock_seconds), updated_at = v_now
     where bucket_key = v_bucket;
    return jsonb_build_object('allowed', false, 'retry_after', p_lock_seconds);
  end if;

  update public.auth_rate_limits set attempts = attempts + 1, updated_at = v_now where bucket_key = v_bucket;
  return jsonb_build_object('allowed', true, 'retry_after', 0);
end $$;

create or replace function public.auth_rate_limit_reset(p_key text, p_action text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.auth_rate_limits where bucket_key = p_action || ':' || p_key;
end $$;

-- ---------------------------------------------------------------------------
-- Owner provisioning and session management
-- ---------------------------------------------------------------------------
create or replace function public.admin_provision_owner(
  p_email text, p_username text, p_token_hash text, p_expires_at timestamptz, p_display_name text default 'Owner'
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_admin public.admin_users%rowtype;
  v_email text := lower(trim(p_email));
  v_username text := lower(trim(p_username));
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid_email'; end if;
  if v_username !~ '^[a-z0-9][a-z0-9._-]{2,31}$' then raise exception 'invalid_username'; end if;

  -- One owner only. Until the owner finishes setup (auth_user_id is still null),
  -- re-running the provisioning script safely replaces the pending link, email and username.
  select * into v_admin from public.admin_users order by created_at limit 1 for update;
  if found then
    if v_admin.auth_user_id is not null then raise exception 'owner_already_provisioned'; end if;
    delete from public.enrollment_tokens where admin_user_id = v_admin.id;
    delete from public.admin_usernames where admin_user_id = v_admin.id;
    update public.admin_users
       set email = v_email,
           display_name = coalesce(nullif(trim(p_display_name), ''), 'Owner'),
           updated_at = now()
     where id = v_admin.id
     returning * into v_admin;
    insert into public.admin_usernames (username, admin_user_id) values (v_username, v_admin.id);
    insert into public.enrollment_tokens (admin_user_id, token_hash, expires_at) values (v_admin.id, p_token_hash, p_expires_at);
    insert into public.audit_logs (actor_label, action, entity_type, entity_id, metadata)
    values ('provisioning', 'admin.reprovisioned', 'admin_user', v_admin.id::text, jsonb_build_object('username', v_username));
    return jsonb_build_object('admin_user_id', v_admin.id, 'email', v_admin.email, 'username', v_username, 'token_expires_at', p_expires_at, 'reissued', true);
  end if;

  insert into public.admin_users (email, display_name) values (v_email, coalesce(nullif(trim(p_display_name), ''), 'Owner'))
  returning * into v_admin;
  insert into public.admin_usernames (username, admin_user_id) values (v_username, v_admin.id);
  insert into public.enrollment_tokens (admin_user_id, token_hash, expires_at) values (v_admin.id, p_token_hash, p_expires_at);
  insert into public.audit_logs (actor_label, action, entity_type, entity_id, metadata)
  values ('provisioning', 'admin.provisioned', 'admin_user', v_admin.id::text, jsonb_build_object('username', v_username));
  return jsonb_build_object('admin_user_id', v_admin.id, 'email', v_admin.email, 'username', v_username, 'token_expires_at', p_expires_at, 'reissued', false);
end $$;

create or replace function public.admin_consume_enrollment_token(p_token_hash text, p_username text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_token public.enrollment_tokens%rowtype;
  v_admin public.admin_users%rowtype;
  v_username text := lower(trim(coalesce(p_username, '')));
begin
  if v_username !~ '^[a-z0-9][a-z0-9._-]{2,31}$' then raise exception 'invalid_username'; end if;
  select * into v_token from public.enrollment_tokens
   where token_hash = p_token_hash and used_at is null and expires_at > now() for update;
  if not found then raise exception 'invalid_enrollment_token'; end if;
  select * into v_admin from public.admin_users where id = v_token.admin_user_id and is_active and auth_user_id is null for update;
  if not found then raise exception 'invalid_enrollment_token'; end if;
  if exists (select 1 from public.admin_usernames where username = v_username and admin_user_id <> v_admin.id) then
    raise exception 'username_taken';
  end if;
  delete from public.admin_usernames where admin_user_id = v_admin.id;
  insert into public.admin_usernames (username, admin_user_id) values (v_username, v_admin.id);
  update public.enrollment_tokens set used_at = now() where id = v_token.id;
  return jsonb_build_object('admin_user_id', v_admin.id, 'email', v_admin.email, 'display_name', v_admin.display_name, 'username', v_username);
end $$;

create or replace function public.admin_link_auth_user(p_admin_user_id uuid, p_auth_user_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.admin_users set auth_user_id = p_auth_user_id, updated_at = now() where id = p_admin_user_id;
  if not found then raise exception 'admin_not_found'; end if;
end $$;

create or replace function public.admin_set_mfa_enrolled(p_admin_user_id uuid, p_enrolled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.admin_users set mfa_enrolled = p_enrolled, updated_at = now() where id = p_admin_user_id;
end $$;

create or replace function public.admin_create_session(
  p_admin_user_id uuid, p_token_hash text, p_idle_minutes integer, p_abs_hours integer,
  p_ip_hash text default null, p_user_agent text default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_session public.admin_sessions%rowtype;
begin
  insert into public.admin_sessions (admin_user_id, token_hash, idle_minutes, idle_expires_at, expires_at, ip_hash, user_agent)
  values (p_admin_user_id, p_token_hash, p_idle_minutes,
          now() + make_interval(mins => p_idle_minutes), now() + make_interval(hours => p_abs_hours),
          p_ip_hash, left(coalesce(p_user_agent, ''), 300))
  returning * into v_session;
  update public.admin_users set last_login_at = now(), updated_at = now() where id = p_admin_user_id;
  return jsonb_build_object('session_id', v_session.id, 'expires_at', v_session.expires_at, 'idle_expires_at', v_session.idle_expires_at);
end $$;

create or replace function public.admin_get_session(p_token_hash text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_s public.admin_sessions%rowtype;
  v_a public.admin_users%rowtype;
  v_username text;
begin
  select * into v_s from public.admin_sessions where token_hash = p_token_hash for update;
  if not found or v_s.revoked_at is not null then return null; end if;
  if v_s.expires_at <= now() or v_s.idle_expires_at <= now() then return null; end if;
  select * into v_a from public.admin_users where id = v_s.admin_user_id and is_active;
  if not found then return null; end if;

  update public.admin_sessions
     set last_seen_at = now(),
         idle_expires_at = least(expires_at, now() + make_interval(mins => idle_minutes))
   where id = v_s.id;

  select username into v_username from public.admin_usernames where admin_user_id = v_a.id order by created_at limit 1;
  return jsonb_build_object(
    'session_id', v_s.id, 'admin_user_id', v_a.id, 'auth_user_id', v_a.auth_user_id,
    'email', v_a.email, 'username', v_username, 'display_name', v_a.display_name,
    'mfa_enrolled', v_a.mfa_enrolled, 'expires_at', v_s.expires_at,
    'idle_expires_at', least(v_s.expires_at, now() + make_interval(mins => v_s.idle_minutes)),
    'idle_minutes', v_s.idle_minutes
  );
end $$;

create or replace function public.admin_revoke_session(p_token_hash text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.admin_sessions set revoked_at = now() where token_hash = p_token_hash and revoked_at is null;
end $$;

create or replace function public.admin_revoke_all_sessions(p_admin_user_id uuid, p_except_token_hash text default null)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare v_count integer;
begin
  update public.admin_sessions set revoked_at = now()
   where admin_user_id = p_admin_user_id and revoked_at is null
     and (p_except_token_hash is null or token_hash <> p_except_token_hash);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function public.admin_replace_recovery_codes(p_admin_user_id uuid, p_code_hashes text[])
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.admin_recovery_codes where admin_user_id = p_admin_user_id;
  insert into public.admin_recovery_codes (admin_user_id, code_hash)
  select p_admin_user_id, h from unnest(p_code_hashes) as h;
end $$;

create or replace function public.admin_consume_recovery_code(p_admin_user_id uuid, p_code_hash text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  update public.admin_recovery_codes set used_at = now()
   where admin_user_id = p_admin_user_id and code_hash = p_code_hash and used_at is null
   returning id into v_id;
  return v_id is not null;
end $$;
