import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CalendarCheck, Download, Plus } from 'lucide-react'
import { downloadCsv, get, patch, post } from '../api'
import {
  EmptyState, ErrorPanel, Field, Modal, Notice, PageHeader, PageLoader,
  RESERVATION_STATUS, StatusBadge, formatDate, formatDateTime, formatMoney,
  todayInput, useAsyncData, useToast,
} from '../ui'

const endpoint = '/admin/reservations'
const statuses = ['all', ...Object.keys(RESERVATION_STATUS)]
const kinds = { reservation: 'Reservation', inquiry: 'Inquiry', waitlist: 'Waitlist' }
const actions = {
  create: ['New reservation', 'Save reservation', 'Reservation created.'],
  edit: ['Edit reservation', 'Save changes', 'Reservation updated.'],
  approve: ['Approve reservation', 'Approve and reserve unit', 'Reservation approved.'],
  'assign-unit': ['Assign unit', 'Save unit assignment', 'Unit assigned.'],
  cancel: ['Cancel reservation', 'Cancel reservation', 'Reservation canceled.'],
  convert: ['Convert to rental', 'Start rental', 'Rental started.'],
}

function ReservationFields({ reservation, unitTypes }) {
  return <>
    <Field label="Storage type" optional>
      <select className="adm-select" name="requestedUnitTypeId" defaultValue={reservation?.requestedUnitTypeId || ''}>
        <option value="">Describe the size below</option>
        {unitTypes.map((type) => (
          <option key={type.id} value={type.id}>{type.name} · {type.dims}</option>
        ))}
      </select>
    </Field>
    <Field label="Requested size or space" optional>
      <input className="adm-input" name="requestedSize" maxLength={160} defaultValue={reservation?.requestedSize || ''} />
    </Field>
    <Field label="Preferred move-in" optional>
      <input className="adm-input" type="date" name="preferredMoveInDate" defaultValue={reservation?.preferredMoveInDate || ''} />
    </Field>
    <Field label="Customer message" optional className="adm-span-2">
      <textarea className="adm-textarea" name="message" maxLength={2000} defaultValue={reservation?.message || ''} />
    </Field>
    <Field label="Office notes" optional className="adm-span-2">
      <textarea className="adm-textarea" name="adminNotes" maxLength={2000} defaultValue={reservation?.adminNotes || ''} />
    </Field>
  </>
}

function CustomerFields({ customers, initialCustomerId }) {
  const [customerId, setCustomerId] = useState(
    customers.some((customer) => customer.id === initialCustomerId) ? initialCustomerId : '',
  )
  return <>
    <Field label="Customer" className="adm-span-2">
      <select className="adm-select" name="customerId" value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
        <option value="">Enter customer details</option>
        {customers.map((customer) => (
          <option key={customer.id} value={customer.id}>
            {customer.fullName}{(customer.email || customer.phone) && ` · ${customer.email || customer.phone}`}
          </option>
        ))}
      </select>
    </Field>
    {!customerId && <>
      <Field label="Full name" className="adm-span-2">
        <input className="adm-input" name="fullName" autoComplete="name" required minLength={2} maxLength={120} />
      </Field>
      <Field label="Email" optional hint="Provide an email or a phone number.">
        <input className="adm-input" type="email" name="email" autoComplete="email" maxLength={254} />
      </Field>
      <Field label="Phone" optional>
        <input className="adm-input" type="tel" name="phone" autoComplete="tel" maxLength={40} />
      </Field>
    </>}
  </>
}

function UnitPicker({ reservation, units }) {
  const available = units.filter((unit) => unit.status === 'available')
  const matching = available.filter((unit) => unit.unitTypeId === reservation.requestedUnitTypeId)
  const other = available.filter((unit) => unit.unitTypeId !== reservation.requestedUnitTypeId)
  if (!available.length) return <Notice>No units are available to assign. Check Storage Units to update availability.</Notice>

  function options(group) {
    return group.map((unit) => (
      <option key={unit.id} value={unit.id}>
        {unit.unitNumber} · {unit.unitTypeName} · {unit.exactSize || unit.unitTypeDims}
      </option>
    ))
  }

  return <>
    <Field label="Available unit">
      <select className="adm-select" name="unitId" defaultValue="" required>
        <option value="" disabled>Choose a unit</option>
        {matching.length > 0 && <optgroup label="Matches requested type">{options(matching)}</optgroup>}
        {other.length > 0 && (
          <optgroup label={reservation.requestedUnitTypeId ? 'Other available units' : 'Available units'}>{options(other)}</optgroup>
        )}
      </select>
    </Field>
    <Field label="Hold days" optional hint="Leave blank to use the default from Settings.">
      <input className="adm-input" type="number" name="holdDays" min={1} max={30} />
    </Field>
  </>
}

function ReservationAction({ action, reservation, customerId, onClose, onSaved }) {
  const { data, loading, error, reload } = useAsyncData(async () => {
    if (action === 'create') {
      const [catalog, directory] = await Promise.all([get('/admin/catalog'), get('/admin/customers')])
      return { unitTypes: catalog.unitTypes, customers: directory.customers }
    }
    if (action === 'edit') return get('/admin/catalog')
    if (action === 'approve' || action === 'assign-unit') return get('/admin/units')
    return {}
  }, [action])
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')
  const close = useCallback(() => {
    if (!busy) onClose()
  }, [busy, onClose])
  const [title, label, success] = actions[action]

  async function submit(event) {
    event.preventDefault()
    setFormError('')
    const fields = new FormData(event.currentTarget)
    const path = reservation ? `${endpoint}/${reservation.id}` : endpoint
    setBusy(true)
    try {
      let result
      if (action === 'create' || action === 'edit') {
        const body = Object.fromEntries(
          ['requestedUnitTypeId', 'requestedSize', 'preferredMoveInDate', 'message', 'adminNotes']
            .map((field) => [field, fields.get(field).trim()]),
        )
        if (!body.requestedUnitTypeId && !body.requestedSize) {
          throw new Error('Choose a storage type or enter the requested size.')
        }
        if (action === 'edit') {
          result = await patch(path, body)
        } else {
          const selected = fields.get('customerId')
          result = await post(path, {
            ...body,
            kind: fields.get('kind'),
            source: fields.get('source'),
            ...(selected ? { customerId: selected } : {
              customer: { fullName: fields.get('fullName'), email: fields.get('email'), phone: fields.get('phone') },
            }),
          })
        }
      } else if (action === 'approve' || action === 'assign-unit') {
        const holdDays = fields.get('holdDays')
        result = await post(`${path}/${action}`, {
          unitId: fields.get('unitId'),
          ...(holdDays && { holdDays: Number(holdDays) }),
        })
      } else if (action === 'convert') {
        result = await post(`${path}/convert`, {
          moveInDate: fields.get('moveInDate'),
          monthlyPriceCents: Math.round(Number(fields.get('rate')) * 100),
          notes: fields.get('notes'),
        })
      } else {
        result = await post(`${path}/cancel`, { reason: fields.get('reason') })
      }
      onSaved(result.reservation, success)
    } catch (error) {
      setFormError(error.message)
      if (action === 'approve' || action === 'assign-unit') reload()
    } finally {
      setBusy(false)
    }
  }

  const needsUnit = action === 'approve' || action === 'assign-unit'
  const canSave = data && !loading && !error && (!needsUnit || data.units.some((unit) => unit.status === 'available'))

  return (
    <Modal open onClose={close} title={title} subtitle={reservation?.reference}
      footer={<>
        <button className="adm-btn adm-btn-secondary" type="button" onClick={close} disabled={busy}>Go back</button>
        <button className={`adm-btn ${action === 'cancel' ? 'adm-btn-danger' : 'adm-btn-primary'}`}
          type="submit" form="reservation-action-form" disabled={busy || !canSave}>
          {busy ? 'Saving…' : label}
        </button>
      </>}>
      {loading && <PageLoader label="Loading options…" />}
      {error && <ErrorPanel error={error} onRetry={reload} />}
      {formError && <Notice tone="error">{formError}</Notice>}
      {!loading && !error && data && (
        <form id="reservation-action-form" className="adm-form-grid" onSubmit={submit}>
          {action === 'create' && <>
            <CustomerFields customers={data.customers} initialCustomerId={customerId} />
            <Field label="Request type">
              <select className="adm-select" name="kind">
                {Object.entries(kinds).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
            </Field>
            <Field label="Received by">
              <select className="adm-select" name="source">
                <option value="phone">Phone</option>
                <option value="walk-in">Walk-in</option>
                <option value="office">Office</option>
              </select>
            </Field>
          </>}
          {(action === 'create' || action === 'edit') && <ReservationFields reservation={reservation} unitTypes={data.unitTypes} />}
          {needsUnit && <UnitPicker reservation={reservation} units={data.units} />}
          {action === 'cancel' && <>
            <p className="adm-span-2">Cancel this request for {reservation.customer.fullName}? Any active hold on its unit will be released.</p>
            <Field label="Cancellation reason" optional className="adm-span-2">
              <textarea className="adm-textarea" name="reason" maxLength={500} />
            </Field>
          </>}
          {action === 'convert' && <>
            <p className="adm-span-2">Start the rental for unit {reservation.assignedUnit.unitNumber}. The unit will be marked occupied.</p>
            <Field label="Move-in date">
              <input className="adm-input" type="date" name="moveInDate" defaultValue={todayInput()} required />
            </Field>
            <Field label="Agreed monthly rate ($)">
              <input className="adm-input" type="number" name="rate" min={0} max={1000000} step="0.01"
                defaultValue={reservation.assignedUnit.monthlyPriceCents == null ? '' : reservation.assignedUnit.monthlyPriceCents / 100} required />
            </Field>
            <Field label="Rental notes" optional className="adm-span-2">
              <textarea className="adm-textarea" name="notes" maxLength={1000} />
            </Field>
          </>}
        </form>
      )}
    </Modal>
  )
}

function ReservationDetail({ reservation, onAction, onClose }) {
  const { customer, status, assignedUnit, reference } = reservation
  const canApprove = status === 'pending' || status === 'waitlisted'
  const canManage = canApprove || status === 'confirmed'
  return (
    <Modal open variant="drawer" title={customer.fullName} subtitle={reference} onClose={onClose}>
      <div className="adm-stack">
        <div><StatusBadge status={status} kind="reservation" /> · {kinds[reservation.kind]}</div>
        <section className="adm-stack-sm">
          <h3>Contact customer</h3>
          {customer.email && <a className="adm-link" href={`mailto:${customer.email}`}>{customer.email}</a>}
          {customer.phone && <a className="adm-link" href={`tel:${customer.phone}`}>{customer.phone}</a>}
          {!customer.email && !customer.phone && <p>No contact details on file.</p>}
        </section>
        <dl className="adm-kv">
          <dt>Storage requested</dt><dd>{reservation.requestedTypeName || reservation.requestedSize || 'Other storage'}</dd>
          {reservation.requestedTypeName && reservation.requestedSize && <><dt>Requested size</dt><dd>{reservation.requestedSize}</dd></>}
          <dt>Preferred move-in</dt><dd>{formatDate(reservation.preferredMoveInDate)}</dd>
          <dt>Received</dt><dd>{formatDate(reservation.createdAt)}</dd>
          <dt>Assigned unit</dt><dd>{assignedUnit?.unitNumber || 'Unassigned'}</dd>
          {assignedUnit?.monthlyPriceCents != null && <><dt>Unit monthly price</dt><dd>{formatMoney(assignedUnit.monthlyPriceCents)}</dd></>}
          {reservation.holdExpiresAt && <><dt>Hold expires</dt><dd>{formatDateTime(reservation.holdExpiresAt)}</dd></>}
          {reservation.cancellationReason && <><dt>Cancellation reason</dt><dd>{reservation.cancellationReason}</dd></>}
          {reservation.message && <><dt>Customer message</dt><dd>{reservation.message}</dd></>}
          {reservation.adminNotes && <><dt>Office notes</dt><dd>{reservation.adminNotes}</dd></>}
        </dl>
        {canManage && <div className="adm-toolbar">
          {canApprove && <button className="adm-btn adm-btn-primary" type="button" onClick={() => onAction('approve')}>Approve</button>}
          {status === 'confirmed' && <>
            <button className="adm-btn adm-btn-secondary" type="button" onClick={() => onAction('assign-unit')}>
              {assignedUnit ? 'Change unit' : 'Assign unit'}
            </button>
            {assignedUnit && <button className="adm-btn adm-btn-primary" type="button" onClick={() => onAction('convert')}>Convert to rental</button>}
          </>}
          <button className="adm-btn adm-btn-secondary" type="button" onClick={() => onAction('edit')}>Edit</button>
          <button className="adm-btn adm-btn-secondary" type="button" onClick={() => onAction('cancel')}>Cancel reservation</button>
        </div>}
      </div>
    </Modal>
  )
}

export default function ReservationsPage() {
  const [params, setParams] = useSearchParams()
  const selectedStatus = params.get('status')
  const status = statuses.includes(selectedStatus) ? selectedStatus : 'all'
  const openId = params.get('open')
  const isCreating = params.get('new') === '1'
  const [search, setSearch] = useState('')
  const [action, setAction] = useState(null)
  const [exporting, setExporting] = useState(false)
  const { data, loading, error, reload, setData } = useAsyncData(() => get(endpoint))
  const toast = useToast()
  const reservations = data?.reservations || []
  const selected = reservations.find((reservation) => reservation.id === openId)
  const query = search.trim().toLowerCase()
  const filtered = reservations.filter((reservation) =>
    (status === 'all' || status === reservation.status) &&
    (!query || [reservation.reference, reservation.customer.fullName, reservation.customer.email,
      reservation.customer.phone, reservation.requestedSize, reservation.requestedTypeName]
      .filter(Boolean).join(' ').toLowerCase().includes(query)),
  ).sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending'))

  const changeParams = useCallback((changes) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value)
        else next.delete(key)
      }
      return next
    })
  }, [setParams])

  const closeDetail = useCallback(() => changeParams({ open: null }), [changeParams])
  const closeAction = useCallback(() => {
    setAction(null)
    if (isCreating) changeParams({ new: null, customerId: null })
  }, [changeParams, isCreating])

  function saved(reservation, message) {
    toast.success(message)
    setAction(null)
    if (reservation) {
      setData((previous) => previous && {
        ...previous,
        reservations: [reservation, ...previous.reservations.filter((item) => item.id !== reservation.id)],
      })
      changeParams({ new: null, customerId: null, open: reservation.id })
    } else if (isCreating) {
      changeParams({ new: null, customerId: null })
    }
    reload()
  }

  async function exportReservations() {
    setExporting(true)
    try {
      await downloadCsv(`${endpoint}/export`, `schultz-reservations-${todayInput()}.csv`)
      toast.success('Reservations exported.')
    } catch (error) {
      toast.error(error.message)
    } finally {
      setExporting(false)
    }
  }

  const activeAction = isCreating ? 'create' : action
  return (
    <div className="adm-stack">
      <PageHeader title="Reservations" description="Manage new requests, unit holds, and the waitlist." actions={<>
        <button className="adm-btn adm-btn-secondary" type="button" onClick={exportReservations} disabled={exporting}>
          <Download size={18} aria-hidden="true" /> {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
        <button className="adm-btn adm-btn-primary" type="button" onClick={() => changeParams({ new: '1', open: null })}>
          <Plus size={18} aria-hidden="true" /> New reservation
        </button>
      </>} />
      {loading && !data && <PageLoader label="Loading reservations…" />}
      {error && <ErrorPanel error={error} onRetry={reload} />}
      {data && <>
        <div className="adm-toolbar">
          <input className="adm-input" type="search" aria-label="Search reservations"
            placeholder="Search by customer, reference, or size" value={search} onChange={(event) => setSearch(event.target.value)} />
          <div className="adm-tabs" aria-label="Reservation status">
            {statuses.map((value) => (
              <button className="adm-tab" key={value} type="button" aria-pressed={value === status}
                onClick={() => changeParams({ status: value === 'all' ? null : value })}>
                {RESERVATION_STATUS[value]?.label || 'All'} <span className="adm-tab-count">{data.counts[value] || 0}</span>
              </button>
            ))}
          </div>
        </div>
        {filtered.length ? (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th scope="col">Customer</th><th scope="col">Storage</th><th scope="col">Move-in</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
              <tbody>
                {filtered.map((reservation) => (
                  <tr key={reservation.id}>
                    <td data-label="Customer">
                      <div className="adm-table-primary">{reservation.customer.fullName}</div>
                      <div className="adm-table-sub">{reservation.reference}</div>
                    </td>
                    <td data-label="Storage">
                      <div>{reservation.requestedTypeName || reservation.requestedSize || 'Storage request'}</div>
                      <div className="adm-table-sub">{reservation.assignedUnit ? `Unit ${reservation.assignedUnit.unitNumber}` : kinds[reservation.kind]}</div>
                    </td>
                    <td data-label="Move-in">{formatDate(reservation.preferredMoveInDate)}</td>
                    <td data-label="Status"><StatusBadge status={reservation.status} kind="reservation" /></td>
                    <td data-label="Actions">
                      <button className="adm-btn adm-btn-secondary adm-btn-sm" type="button"
                        aria-label={`View reservation ${reservation.reference} for ${reservation.customer.fullName}`}
                        onClick={() => changeParams({ open: reservation.id })}>View</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState icon={CalendarCheck} title={reservations.length ? 'No matching reservations' : 'No reservations yet'}>
          {reservations.length ? 'Try another search or status.' : 'New website requests appear here. Add a reservation for a customer who calls or visits.'}
        </EmptyState>}
        {openId && !selected && !loading && <Notice>This reservation is unavailable. <button className="adm-link" type="button" onClick={closeDetail}>Dismiss</button></Notice>}
      </>}
      {selected && !activeAction && <ReservationDetail reservation={selected} onAction={setAction} onClose={closeDetail} />}
      {activeAction && (isCreating || selected) && <ReservationAction key={`${activeAction}-${selected?.id || 'new'}`}
        action={activeAction} reservation={isCreating ? null : selected} customerId={params.get('customerId')}
        onClose={closeAction} onSaved={saved} />}
    </div>
  )
}
