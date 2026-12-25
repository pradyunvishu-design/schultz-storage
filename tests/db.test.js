import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readMigration = (name) => fs.readFileSync(path.join(root, 'supabase/migrations', name), 'utf8')
const MIGRATIONS = ['0001_schema.sql', '0002_functions.sql', '0003_rls.sql']
const SEED = readMigration('0004_seed_catalog.sql')

let db

const q = (sql, params) => db.query(sql, params)
const one = async (sql, params) => (await q(sql, params)).rows[0]
const rpc = async (sql, params) => (await q(sql, params)).rows[0].r

async function asRole(role, fn) {
  await db.exec(`set role ${role}`)
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
  }
}

async function addUnit(typeId, { number, price = null, status = 'available', category = null } = {}) {
  const row = await one(
    `insert into public.storage_units (unit_number, category_id, unit_type_id, monthly_price_cents, status)
     values ($1, coalesce($2, (select category_id from public.unit_types where id = $3)), $3, $4, $5)
     returning id`,
    [number, category, typeId, price, status],
  )
  return row.id
}

const UUID = () => crypto.randomUUID()

const reservationPayload = (overrides = {}) => ({
  fullName: 'Dana Example',
  email: 'dana@example.com',
  phone: null,
  unitTypeId: 'commercial-30',
  requestedSize: null,
  preferredMoveInDate: null,
  message: 'Need room for inventory.',
  source: 'website',
  idempotencyKey: UUID(),
  ...overrides,
})

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
  `)
  for (const file of MIGRATIONS) await db.exec(readMigration(file))
}, 40_000)

afterAll(async () => {
  await db?.close()
})

beforeEach(async () => {
  await db.exec(`
    truncate table
      public.payments, public.rentals, public.waitlist_entries, public.reservations,
      public.customers, public.storage_units, public.unit_types, public.storage_categories,
      public.notifications, public.audit_logs, public.analytics_events,
      public.admin_users, public.admin_usernames, public.enrollment_tokens,
      public.admin_sessions, public.admin_recovery_codes, public.auth_rate_limits,
      public.public_availability, public.business_settings
    restart identity cascade;
    insert into public.business_settings (id) values (true);
  `)
  await db.exec(SEED)
})

describe('database security (RLS and grants)', () => {
  it('lets anon read only the safe public_availability projection', async () => {
    const rows = await asRole('anon', () => q('select unit_type_id, available_count, total_count from public.public_availability'))
    expect(rows.rows).toHaveLength(8)
    expect(rows.rows[0]).not.toHaveProperty('monthly_price_cents')

    await expect(asRole('anon', () => q('select * from public.admin_users'))).rejects.toThrow(/permission denied/i)
    await expect(asRole('anon', () => q('select * from public.storage_units'))).rejects.toThrow(/permission denied/i)
    await expect(asRole('anon', () => q('select * from public.customers'))).rejects.toThrow(/permission denied/i)
    await expect(asRole('anon', () => q('select * from public.reservations'))).rejects.toThrow(/permission denied/i)
    await expect(asRole('anon', () => q('select * from public.audit_logs'))).rejects.toThrow(/permission denied/i)
    await expect(asRole('anon', () => q('select * from public.admin_sessions'))).rejects.toThrow(/permission denied/i)
  })

  it('prevents anon and authenticated from writing public data or calling server functions', async () => {
    await expect(
      asRole('anon', () => q("update public.public_availability set available_count = 99 where unit_type_id = 'commercial-40'")),
    ).rejects.toThrow(/permission denied/i)
    await expect(asRole('authenticated', () => q('select * from public.customers'))).rejects.toThrow(/permission denied/i)
    await expect(
      asRole('anon', () => q('select public.submit_reservation($1::jsonb)', [JSON.stringify(reservationPayload())])),
    ).rejects.toThrow(/permission denied/i)
    await expect(asRole('authenticated', () => q("select public.admin_expire_holds()"))).rejects.toThrow(/permission denied/i)
    await expect(asRole('anon', () => q("select public.admin_provision_owner('a@b.co','owner','h',now())"))).rejects.toThrow(/permission denied/i)
  })

  it('allows service_role full access and blocks creating objects in public', async () => {
    const rows = await asRole('service_role', () => q('select count(*)::int as n from public.unit_types'))
    expect(rows.rows[0].n).toBe(8)
    await expect(asRole('anon', () => q('create table public.sneaky (id int)'))).rejects.toThrow(/permission denied/i)
  })
})

describe('public catalog derivation', () => {
  it('seeds no inventory or prices, so every type starts as “call” with no price', async () => {
    const rows = (await q('select unit_type_id, status, total_count, available_count, monthly_price_from_cents from public.public_availability order by unit_type_id')).rows
    expect(rows).toHaveLength(8)
    for (const row of rows) {
      expect(row.status).toBe('call')
      expect(row.total_count).toBe(0)
      expect(row.monthly_price_from_cents).toBeNull()
    }
  })

  it('derives available / limited / waitlist / call from real units, threshold, waitlist and pricing settings', async () => {
    await addUnit('commercial-40', { number: 'C-1', price: 16000 })
    await addUnit('commercial-40', { number: 'C-2', price: 15000 })
    await addUnit('commercial-40', { number: 'C-3', price: 12000, status: 'maintenance' })
    await addUnit('vault', { number: 'V-1', price: 8000, status: 'maintenance' })

    const status = async (id) =>
      (await one('select status, available_count, total_count, monthly_price_from_cents from public.public_availability where unit_type_id = $1', [id]))

    // 2 available <= default threshold 2 → limited; price is the cheapest AVAILABLE unit.
    expect(await status('commercial-40')).toMatchObject({ status: 'limited', available_count: 2, total_count: 3, monthly_price_from_cents: 15000 })
    // 0 available with inventory → waitlist while waitlist is enabled.
    expect(await status('vault')).toMatchObject({ status: 'waitlist', available_count: 0, total_count: 1 })

    // Raising inventory above the threshold makes it “available”.
    await addUnit('commercial-40', { number: 'C-4', price: 17000 })
    expect(await status('commercial-40')).toMatchObject({ status: 'available', available_count: 3 })

    // Changing the threshold to 3 makes 3 available “limited” again.
    await q('update public.business_settings set low_availability_threshold = 3 where id = true')
    expect((await status('commercial-40')).status).toBe('limited')

    // Turning off waitlist makes a full type “call”.
    await q('update public.business_settings set waitlist_enabled = false where id = true')
    expect((await status('vault')).status).toBe('call')

    // Turning off public pricing hides prices (null).
    await q('update public.business_settings set public_pricing_enabled = false where id = true')
    expect((await status('commercial-40')).monthly_price_from_cents).toBeNull()

    // Type-level default price is used when no available unit has its own price.
    await q("update public.unit_types set default_monthly_price_cents = 9900 where id = 'commercial-30'")
    await addUnit('commercial-30', { number: 'M-1' })
    await q('update public.business_settings set public_pricing_enabled = true where id = true')
    expect((await status('commercial-30')).monthly_price_from_cents).toBe(9900)

    // Archiving the last unit removes it from counts.
    await q("update public.storage_units set status = 'archived', archived_at = now() where unit_number = 'V-1'")
    expect(await status('vault')).toMatchObject({ status: 'call', total_count: 0 })
  })
})

describe('public reservation submission', () => {
  it('creates an inquiry when no inventory exists, notifies the owner, and is idempotent on retry', async () => {
    const payload = reservationPayload({ unitTypeId: 'commercial-40', email: 'Dana@Example.com' })
    const first = await rpc('select public.submit_reservation($1::jsonb) as r', [JSON.stringify(payload)])
    expect(first).toMatchObject({ kind: 'inquiry', status: 'pending', replayed: false })
    expect(first.reference).toMatch(/^R-/)

    const replay = await rpc('select public.submit_reservation($1::jsonb) as r', [JSON.stringify(payload)])
    expect(replay).toMatchObject({ id: first.id, reference: first.reference, replayed: true })

    expect((await one('select count(*)::int as n from public.reservations')).n).toBe(1)
    expect((await one('select count(*)::int as n from public.customers')).n).toBe(1)
    expect((await one('select count(*)::int as n from public.notifications')).n).toBe(1)
    expect((await one("select count(*)::int as n from public.analytics_events where event = 'reservation_submit'")).n).toBe(1)
    const audit = await one("select count(*)::int as n from public.audit_logs where action = 'reservation.submitted'")
    expect(audit.n).toBe(1)
  })

  it('creates a pending reservation when a type has availability and reuses the same customer for repeat contact', async () => {
    await addUnit('commercial-30', { number: 'M-1', price: 10000 })
    const first = await rpc('select public.submit_reservation($1::jsonb) as r', [
      JSON.stringify(reservationPayload({ idempotencyKey: UUID(), email: 'dana@example.com', phone: '281-555-0101' })),
    ])
    expect(first).toMatchObject({ kind: 'reservation', status: 'pending' })

    const second = await rpc('select public.submit_reservation($1::jsonb) as r', [
      JSON.stringify(reservationPayload({ idempotencyKey: UUID(), fullName: 'Dana E.', email: null, phone: '(281) 555-0101' })),
    ])
    expect(second.kind).toBe('reservation')
    expect((await one('select count(*)::int as n from public.customers')).n).toBe(1)
    const customer = await one('select email, phone from public.customers')
    expect(customer).toEqual({ email: 'dana@example.com', phone: '2815550101' })
  })

  it('creates a waitlist entry when a type is full and waitlist is enabled', async () => {
    await addUnit('boat-rv-40', { number: 'B-1', status: 'maintenance' })
    const result = await rpc('select public.submit_reservation($1::jsonb) as r', [
      JSON.stringify(reservationPayload({ unitTypeId: 'boat-rv-40', email: null, phone: '2815550199', fullName: 'Boater' })),
    ])
    expect(result).toMatchObject({ kind: 'waitlist', status: 'waitlisted' })
    const entry = await one('select unit_type_id, status, reservation_id from public.waitlist_entries')
    expect(entry).toMatchObject({ unit_type_id: 'boat-rv-40', status: 'waiting', reservation_id: result.id })
    const note = await one('select type, link from public.notifications where type = $1', ['waitlist'])
    expect(note.link).toBe(`/admin/reservations?open=${result.id}`)
  })

  it('rejects missing or invalid contact details without creating anything', async () => {
    const submit = (overrides) => rpc('select public.submit_reservation($1::jsonb) as r', [JSON.stringify(reservationPayload(overrides))])
    await expect(submit({ fullName: 'A' })).rejects.toThrow('invalid_name')
    await expect(submit({ email: null, phone: null })).rejects.toThrow('contact_required')
    await expect(submit({ email: 'not-an-email' })).rejects.toThrow('invalid_email')
    await expect(submit({ preferredMoveInDate: 'soon' })).rejects.toThrow('invalid_move_in_date')
    expect((await one('select count(*)::int as n from public.reservations')).n).toBe(0)
  })
})

describe('admin reservation lifecycle (locking and double-booking protection)', () => {
  it('approves, blocks double-booking, reassigns, cancels and releases holds', async () => {
    const unit1 = await addUnit('commercial-40', { number: 'C-1', price: 15000 })
    const unit2 = await addUnit('commercial-40', { number: 'C-2', price: 16000 })
    const unit3 = await addUnit('commercial-40', { number: 'C-3', price: 17000 })
    const r1 = (await rpc('select public.submit_reservation($1::jsonb) as r', [JSON.stringify(reservationPayload({ unitTypeId: 'commercial-40' }))])).id
    const r2 = (await rpc('select public.submit_reservation($1::jsonb) as r', [
      JSON.stringify(reservationPayload({ unitTypeId: 'commercial-40', email: 'other@example.com', fullName: 'Other Person' })),
    ])).id

    const approved = await rpc('select public.admin_approve_reservation($1::uuid, $2::uuid, $3::uuid, $4::int) as r', [
      null, r1, unit1, 2,
    ])
    expect(approved.status).toBe('confirmed')
    expect(approved.assigned_unit_id).toBe(unit1)
    expect((await one('select status from public.storage_units where id = $1', [unit1])).status).toBe('reserved')
    // 3 units, 1 reserved → 2 available, threshold 2 → limited
    expect((await one("select status, available_count from public.public_availability where unit_type_id = 'commercial-40'"))).toMatchObject({
      status: 'limited',
      available_count: 2,
    })

    // Approving again is rejected; approving the second request onto the reserved unit is rejected.
    await expect(rpc('select public.admin_approve_reservation($1::uuid, $2::uuid, $3::uuid, $4::int) as r', [null, r1, unit2, 2])).rejects.toThrow('invalid_status')
    await expect(rpc('select public.admin_approve_reservation($1::uuid, $2::uuid, $3::uuid, $4::int) as r', [null, r2, unit1, 2])).rejects.toThrow('unit_not_available')
    // Approving the second request onto a free unit succeeds.
    await rpc('select public.admin_approve_reservation($1::uuid, $2::uuid, $3::uuid, $4::int) as r', [null, r2, unit2, 2])
    await expect(rpc('select public.admin_approve_reservation($1::uuid, $2::uuid, $3::uuid, $4::int) as r', [null, r2, unit3, 2])).rejects.toThrow('invalid_status')

    // Reassigning r1 from unit1 to the only free unit (unit3) releases unit1.
    const moved = await rpc('select public.admin_assign_unit($1::uuid, $2::uuid, $3::uuid, $4::int) as r', [null, r1, unit3, 2])
    expect(moved.assigned_unit_id).toBe(unit3)
    expect((await one('select status from public.storage_units where id = $1', [unit1])).status).toBe('available')
    expect((await one('select status from public.storage_units where id = $1', [unit3])).status).toBe('reserved')
    await expect(rpc('select public.admin_assign_unit($1::uuid, $2::uuid, $3::uuid, $4::int) as r', [null, r1, unit2, 2])).rejects.toThrow('unit_not_available')

    // Canceling releases the unit and cannot be repeated into a different state.
    const canceled = await rpc('select public.admin_cancel_reservation($1::uuid, $2::uuid, $3::text) as r', [null, r1, 'Changed plans'])
    expect(canceled.status).toBe('canceled')
    expect(canceled.cancellation_reason).toBe('Changed plans')
    expect((await one('select status from public.storage_units where id = $1', [unit3])).status).toBe('available')
    const again = await rpc('select public.admin_cancel_reservation($1::uuid, $2::uuid, $3::text) as r', [null, r1, null])
    expect(again.status).toBe('canceled')
  })

  it('converts a confirmed reservation into a rental, enforces one active rental per unit, and ends it cleanly', async () => {
    const unit1 = await addUnit('commercial-40', { number: 'C-1' }) // no unit-level price
    const r1 = (await rpc('select public.submit_reservation($1::jsonb) as r', [JSON.stringify(reservationPayload({ unitTypeId: 'commercial-40' }))])).id
    await rpc('select public.admin_approve_reservation($1::uuid, $2::uuid, $3::uuid, $4::int) as r', [null, r1, unit1, 2])

    // No rate on the unit and none supplied → rate_required.
    await expect(rpc('select public.admin_convert_reservation($1::uuid, $2::uuid, $3::date, $4::int, $5::text) as r', [null, r1, null, null, null])).rejects.toThrow('rate_required')

    const rental = await rpc('select public.admin_convert_reservation($1::uuid, $2::uuid, $3::date, $4::int, $5::text) as r', [null, r1, null, 12500, 'Signed lease'])
    expect(rental).toMatchObject({ status: 'active', monthly_rate_cents: 12500, notes: 'Signed lease' })
    expect((await one('select status from public.reservations where id = $1', [r1])).status).toBe('completed')
    expect((await one('select status from public.storage_units where id = $1', [unit1])).status).toBe('occupied')
    // Occupied unit is no longer available publicly and no longer “limited”.
    expect((await one("select status, available_count from public.public_availability where unit_type_id = 'commercial-40'"))).toMatchObject({
      status: 'waitlist',
      available_count: 0,
    })

    // Completed reservations cannot be canceled or converted again, and the unit cannot be double-booked.
    await expect(rpc('select public.admin_cancel_reservation($1::uuid, $2::uuid, $3::text) as r', [null, r1, null])).rejects.toThrow('completed_cannot_cancel')
    await expect(rpc('select public.admin_convert_reservation($1::uuid, $2::uuid, $3::date, $4::int, $5::text) as r', [null, r1, null, 12500, null])).rejects.toThrow('invalid_status')
    const r2 = (await rpc('select public.submit_reservation($1::jsonb) as r', [
      JSON.stringify(reservationPayload({ unitTypeId: 'commercial-40', email: 'second@example.com', fullName: 'Second Person' })),
    ])).id
    await expect(rpc('select public.admin_approve_reservation($1::uuid, $2::uuid, $3::uuid, $4::int) as r', [null, r2, unit1, 2])).rejects.toThrow('unit_not_available')

    // Database-level unique index backs up the application lock.
    await expect(
      q("insert into public.rentals (customer_id, unit_id, monthly_rate_cents) values ((select id from public.customers limit 1), $1, 10000)", [unit1]),
    ).rejects.toThrow(/duplicate key|unique/i)

    // Ending the rental frees the unit; maintenance can be chosen instead of available.
    const ended = await rpc('select public.admin_end_rental($1::uuid, $2::uuid, $3::date, $4::text, $5::text) as r', [null, rental.id, null, 'available', null])
    expect(ended.status).toBe('ended')
    expect((await one('select status from public.storage_units where id = $1', [unit1])).status).toBe('available')
    await expect(rpc('select public.admin_end_rental($1::uuid, $2::uuid, $3::date, $4::text, $5::text) as r', [null, rental.id, null, 'available', null])).rejects.toThrow('invalid_status')
  })

  it('expires stale holds, releases the unit, notifies the owner, and generates alerts once per day', async () => {
    const unit1 = await addUnit('commercial-40', { number: 'C-1', price: 15000 })
    await addUnit('commercial-40', { number: 'C-2', price: 16000 })
    const r1 = (await rpc('select public.submit_reservation($1::jsonb) as r', [
      JSON.stringify(reservationPayload({ unitTypeId: 'commercial-40', preferredMoveInDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) })),
    ])).id
    await rpc('select public.admin_approve_reservation($1::uuid, $2::uuid, $3::uuid, $4::int) as r', [null, r1, unit1, 2])

    // One of two units is still available → limited → low-availability alert; plus move-in reminder, each at most once per 24h.
    await q('select public.admin_generate_alerts()')
    await q('select public.admin_generate_alerts()')
    expect((await one("select count(*)::int as n from public.notifications where type = 'low_availability'")).n).toBe(1)
    expect((await one("select count(*)::int as n from public.notifications where type = 'move_in'")).n).toBe(1)

    // Backdate the hold → expiry cancels it and frees the unit.
    await q("update public.reservations set hold_expires_at = now() - interval '1 hour' where id = $1", [r1])
    const expired = (await one('select public.admin_expire_holds() as n')).n
    expect(Number(expired)).toBe(1)
    expect(await one('select status, cancellation_reason from public.reservations where id = $1', [r1])).toEqual({
      status: 'canceled',
      cancellation_reason: 'Hold expired',
    })
    expect((await one('select status from public.storage_units where id = $1', [unit1])).status).toBe('available')
    expect((await one("select count(*)::int as n from public.notifications where title = 'Reservation hold expired'")).n).toBe(1)
  })
})

describe('owner provisioning, sessions, recovery codes and rate limits', () => {
  it('provisions one owner, allows reissuing the setup link before setup, then locks the account', async () => {
    const expires = new Date(Date.now() + 3600_000).toISOString()
    const first = await rpc('select public.admin_provision_owner($1::text, $2::text, $3::text, $4::timestamptz, $5::text) as r', [
      'owner@example.com', 'owner1', 'hash-one', expires, 'Owner',
    ])
    expect(first.reissued).toBe(false)

    // Before setup completes, running provisioning again replaces the pending token/username/email.
    const second = await rpc('select public.admin_provision_owner($1::text, $2::text, $3::text, $4::timestamptz, $5::text) as r', [
      'new-owner@example.com', 'owner2', 'hash-two', expires, 'New Owner',
    ])
    expect(second.reissued).toBe(true)
    expect(second.admin_user_id).toBe(first.admin_user_id)
    expect((await one('select count(*)::int as n from public.admin_users')).n).toBe(1)
    expect((await one('select count(*)::int as n from public.enrollment_tokens')).n).toBe(1)
    expect((await one('select username from public.admin_usernames')).username).toBe('owner2')

    // Old token no longer works; new one is consumed once.
    await expect(rpc('select public.admin_consume_enrollment_token($1::text, $2::text) as r', ['hash-one', 'owner2'])).rejects.toThrow('invalid_enrollment_token')
    const consumed = await rpc('select public.admin_consume_enrollment_token($1::text, $2::text) as r', ['hash-two', 'owner2'])
    expect(consumed.email).toBe('new-owner@example.com')
    await expect(rpc('select public.admin_consume_enrollment_token($1::text, $2::text) as r', ['hash-two', 'owner2'])).rejects.toThrow('invalid_enrollment_token')

    // Once the auth user is linked, setup is complete and provisioning is locked.
    await q("select public.admin_link_auth_user($1::uuid, $2::uuid)", [first.admin_user_id, UUID()])
    await expect(
      rpc('select public.admin_provision_owner($1::text, $2::text, $3::text, $4::timestamptz, $5::text) as r', [
        'x@example.com', 'owner3', 'hash-three', expires, 'X',
      ]),
    ).rejects.toThrow('owner_already_provisioned')
  })

  it('validates sessions against idle and absolute deadlines, and revokes them', async () => {
    const adminId = (await rpc('select public.admin_provision_owner($1::text, $2::text, $3::text, $4::timestamptz, $5::text) as r', [
      'owner@example.com', 'owner', 'hash', new Date(Date.now() + 3600_000).toISOString(), 'Owner',
    ])).admin_user_id
    const session = await rpc('select public.admin_create_session($1::uuid, $2::text, $3::int, $4::int, $5::text, $6::text) as r', [
      adminId, 'session-token-hash', 30, 8, 'ip-hash', 'test-agent',
    ])
    expect(session.session_id).toBeTruthy()
    const active = await rpc('select public.admin_get_session($1::text) as r', ['session-token-hash'])
    expect(active).toMatchObject({ admin_user_id: adminId, email: 'owner@example.com', username: 'owner' })
    expect(new Date(active.expires_at) - Date.now()).toBeLessThanOrEqual(8 * 3600_000 + 5000)

    // Idle deadline passes → invalid.
    await q("update public.admin_sessions set idle_expires_at = now() - interval '1 second' where id = $1", [session.session_id])
    expect(await rpc('select public.admin_get_session($1::text) as r', ['session-token-hash'])).toBeNull()
    // Restore idle but pass the absolute deadline → invalid.
    await q("update public.admin_sessions set idle_expires_at = now() + interval '10 minutes', expires_at = now() - interval '1 second' where id = $1", [session.session_id])
    expect(await rpc('select public.admin_get_session($1::text) as r', ['session-token-hash'])).toBeNull()

    // Fresh session: revoke single and revoke all.
    await rpc('select public.admin_create_session($1::uuid, $2::text, $3::int, $4::int, $5::text, $6::text) as r', [adminId, 'hash-a', 30, 8, null, null])
    await rpc('select public.admin_create_session($1::uuid, $2::text, $3::int, $4::int, $5::text, $6::text) as r', [adminId, 'hash-b', 30, 8, null, null])
    await rpc('select public.admin_revoke_session($1::text) as r', ['hash-a'])
    expect(await rpc('select public.admin_get_session($1::text) as r', ['hash-a'])).toBeNull()
    expect(await rpc('select public.admin_get_session($1::text) as r', ['hash-b'])).not.toBeNull()
    // Revokes every not-yet-revoked session, including the earlier expired one; hash-a was already revoked.
    const revoked = Number((await one('select public.admin_revoke_all_sessions($1::uuid, $2::text) as n', [adminId, null])).n)
    expect(revoked).toBe(2)
    expect(await rpc('select public.admin_get_session($1::text) as r', ['hash-b'])).toBeNull()
  })

  it('stores recovery codes hashed and consumes each at most once', async () => {
    const adminId = (await rpc('select public.admin_provision_owner($1::text, $2::text, $3::text, $4::timestamptz, $5::text) as r', [
      'owner@example.com', 'owner', 'hash', new Date(Date.now() + 3600_000).toISOString(), 'Owner',
    ])).admin_user_id
    await rpc('select public.admin_replace_recovery_codes($1::uuid, $2::text[]) as r', [adminId, ['hash-a', 'hash-b']])
    expect((await one('select count(*)::int as n from public.admin_recovery_codes')).n).toBe(2)
    expect(await rpc('select public.admin_consume_recovery_code($1::uuid, $2::text) as r', [adminId, 'hash-a'])).toBe(true)
    expect(await rpc('select public.admin_consume_recovery_code($1::uuid, $2::text) as r', [adminId, 'hash-a'])).toBe(false)
    expect(await rpc('select public.admin_consume_recovery_code($1::uuid, $2::text) as r', [adminId, 'hash-b'])).toBe(true)
    // Replacing codes clears used ones.
    await rpc('select public.admin_replace_recovery_codes($1::uuid, $2::text[]) as r', [adminId, ['hash-c']])
    expect(await rpc('select public.admin_consume_recovery_code($1::uuid, $2::text) as r', [adminId, 'hash-c'])).toBe(true)
  })

  it('rate limits atomically and resets cleanly', async () => {
    const hit = (key = '1.2.3.4', action = 'login_ip') =>
      rpc('select public.auth_rate_limit_hit($1::text, $2::text, $3::int, $4::int, $5::int) as r', [key, action, 3, 900, 900])
    expect((await hit()).allowed).toBe(true)
    expect((await hit()).allowed).toBe(true)
    expect((await hit()).allowed).toBe(true)
    const locked = await hit()
    expect(locked.allowed).toBe(false)
    expect(locked.retry_after).toBeGreaterThan(0)
    expect((await hit('other-ip')).allowed).toBe(true)
    await q('select public.auth_rate_limit_reset($1::text, $2::text)', ['1.2.3.4', 'login_ip'])
    expect((await hit()).allowed).toBe(true)
  })
})
