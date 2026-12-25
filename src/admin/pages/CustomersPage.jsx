import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { del, get, patch, post } from '../api'
import {
  ConfirmDialog, EmptyState, ErrorPanel, Field, Modal, Notice, PageHeader,
  PageLoader, StatusBadge, formatDate, formatMoney, formatPhone, todayInput,
  useAsyncData, useToast,
} from '../ui'

const customersPath = '/admin/customers'
const rentalsPath = '/admin/rentals'

function Contact({ customer }) {
  return <div className="adm-stack">
    {customer.email && <a href={`mailto:${customer.email}`}>{customer.email}</a>}
    {customer.phone && <a href={`tel:${customer.phone}`}>{formatPhone(customer.phone)}</a>}
  </div>
}

function RentalSummary({ rental, children }) {
  return <article className="adm-card adm-stack">
    <strong>Unit {rental.unit?.unitNumber || '—'} · {rental.status}</strong>
    <span>{formatMoney(rental.monthlyRateCents)} per month</span>
    <span>Move-in {formatDate(rental.moveInDate)}{rental.moveOutDate && ` · Move-out ${formatDate(rental.moveOutDate)}`}</span>
    {rental.notes && <p>{rental.notes}</p>}
    {children}
  </article>
}

function CustomerForm({ action, busy, error, onClose, onSubmit }) {
  const { type, customer, rental } = action
  const customerForm = type === 'customer'
  const title = customerForm ? (customer ? 'Edit customer' : 'Add customer')
    : type === 'payment' ? 'Record payment' : 'End rental'
  return <Modal open title={title} onClose={onClose}>
    <form className="adm-stack" onSubmit={(event) => {
      event.preventDefault()
      onSubmit(new FormData(event.currentTarget))
    }}>
      {error && <Notice tone="error">{error}</Notice>}
      {customerForm && <>
        <Field label="Full name"><input className="adm-input" name="fullName" required minLength={2} maxLength={120} defaultValue={customer?.fullName} /></Field>
        <Field label="Email" optional><input className="adm-input" type="email" name="email" maxLength={254} defaultValue={customer?.email || ''} /></Field>
        <Field label="Phone" optional hint="Enter at least one contact method."><input className="adm-input" type="tel" name="phone" maxLength={40} defaultValue={customer?.phone || ''} /></Field>
        <Field label="Internal notes" optional><textarea className="adm-textarea" name="notes" maxLength={1000} defaultValue={customer?.notes || ''} /></Field>
      </>}
      {type === 'payment' && <>
        <p>Record a payment already received for unit {rental.unit?.unitNumber || '—'}.</p>
        <Field label="Amount in dollars"><input className="adm-input" name="amount" type="number" min=".01" max="1000000" step=".01" required /></Field>
        <Field label="Payment date"><input className="adm-input" name="paidOn" type="date" defaultValue={todayInput()} required /></Field>
        <Field label="Method"><select className="adm-select" name="method">
          <option value="cash">Cash</option><option value="check">Check</option>
          <option value="card">Card</option><option value="ach">Bank transfer</option><option value="other">Other</option>
        </select></Field>
        <Field label="Reference" optional><input className="adm-input" name="reference" maxLength={120} /></Field>
      </>}
      {type === 'end' && <>
        <Field label="Move-out date"><input className="adm-input" name="moveOutDate" type="date" min={rental.moveInDate} defaultValue={todayInput()} required /></Field>
        <Field label="Unit status after move-out"><select className="adm-select" name="unitStatus">
          <option value="available">Available</option><option value="maintenance">Maintenance</option>
        </select></Field>
        <Field label="Notes" optional><textarea className="adm-textarea" name="notes" maxLength={1000} /></Field>
      </>}
      <div className="adm-toolbar">
        <button className="adm-btn adm-btn-secondary" type="button" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="adm-btn adm-btn-primary" type="submit" disabled={busy}>
          {busy ? 'Saving…' : type === 'end' ? 'End rental' : 'Save'}
        </button>
      </div>
    </form>
  </Modal>
}

export default function CustomersPage() {
  const [params, setParams] = useSearchParams()
  const [tab, setTab] = useState('customers')
  const [query, setQuery] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [rentalStatus, setRentalStatus] = useState('all')
  const [action, setAction] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const toast = useToast()
  const selected = params.get('open')
  const creating = params.get('new') === '1'
  const list = useAsyncData(() => get(tab === 'customers'
    ? `${customersPath}?includeArchived=${showArchived ? 1 : 0}`
    : rentalsPath), [tab, showArchived])
  const detail = useAsyncData(() => selected ? get(`${customersPath}/${selected}`) : Promise.resolve(null), [selected])
  const profile = detail.data?.customer?.id === selected ? detail.data : null
  const activeAction = action || (creating ? { type: 'customer' } : null)

  function changeParam(key, value) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next)
  }

  function openAction(next) {
    setError('')
    setAction(next)
  }

  function closeAction() {
    if (busy) return
    setAction(null)
    setError('')
    if (creating) changeParam('new', null)
  }

  async function save(fields) {
    setBusy(true)
    setError('')
    const { type, customer, rental, payment } = activeAction
    try {
      if (type === 'customer') {
        const body = Object.fromEntries(fields)
        if (!body.email.trim() && !body.phone.trim()) throw new Error('Enter an email address or phone number.')
        if (customer) await patch(`${customersPath}/${customer.id}`, body)
        else await post(customersPath, body)
      }
      if (type === 'archive' || type === 'restore') {
        await patch(`${customersPath}/${customer.id}`, { archived: type === 'archive' })
      }
      if (type === 'delete') await del(`${customersPath}/${customer.id}`)
      if (type === 'payment') {
        const { amount, ...body } = Object.fromEntries(fields)
        await post(`${rentalsPath}/${rental.id}/payments`, { ...body, amountCents: Math.round(Number(amount) * 100) })
      }
      if (type === 'end') await post(`${rentalsPath}/${rental.id}/end`, Object.fromEntries(fields))
      if (type === 'void') await post(`/admin/payments/${payment.id}/void`)
      toast.success({
        customer: 'Customer saved', archive: 'Customer archived', restore: 'Customer restored',
        delete: 'Customer deleted', payment: 'Payment recorded', end: 'Rental ended', void: 'Payment voided',
      }[type])
      setAction(null)
      if (creating) changeParam('new', null)
      if (type === 'delete') changeParam('open', null)
      else if (selected) detail.reload()
      list.reload()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  const customers = (list.data?.customers || []).filter((customer) =>
    [customer.fullName, customer.email, customer.phone].filter(Boolean).join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const rentals = (list.data?.rentals || []).filter((rental) => rentalStatus === 'all' || rental.status === rentalStatus)
  const confirmations = {
    archive: ['Archive customer', 'Hide this customer from the active directory. You can restore their profile later.'],
    restore: ['Restore customer', 'Return this profile to the active directory.'],
    delete: ['Delete customer permanently', 'Permanently remove this customer profile? This action cannot be undone.'],
    void: ['Void payment', 'This payment will be excluded from verified revenue.'],
  }
  const confirmation = confirmations[activeAction?.type]

  function rentalActions(rental) {
    return <div className="adm-toolbar">
      <button type="button" className="adm-btn adm-btn-secondary adm-btn-sm" onClick={() => openAction({ type: 'payment', rental })}>Record payment</button>
      {rental.status === 'active' && <button type="button" className="adm-btn adm-btn-secondary adm-btn-sm" onClick={() => openAction({ type: 'end', rental })}>End rental</button>}
    </div>
  }

  return <div className="adm-stack">
    <PageHeader title="Customers" description="Manage customer profiles, rentals and payments."
      actions={<button type="button" className="adm-btn adm-btn-primary" onClick={() => openAction({ type: 'customer' })}>Add customer</button>} />
    <div className="adm-toolbar" aria-label="Customer views">
      <button type="button" className={`adm-btn adm-btn-${tab === 'customers' ? 'primary' : 'secondary'}`} aria-pressed={tab === 'customers'} onClick={() => setTab('customers')}>Customers</button>
      <button type="button" className={`adm-btn adm-btn-${tab === 'rentals' ? 'primary' : 'secondary'}`} aria-pressed={tab === 'rentals'} onClick={() => setTab('rentals')}>Rentals & payments</button>
    </div>

    {tab === 'customers' ? <div className="adm-toolbar">
      <Field label="Search customers"><input className="adm-input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></Field>
      <label><input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} /> Show archived customers</label>
    </div> : <Field label="Rental status">
      <select className="adm-select" value={rentalStatus} onChange={(event) => setRentalStatus(event.target.value)}>
        <option value="all">All</option><option value="active">Active</option><option value="ended">Ended</option><option value="canceled">Canceled</option>
      </select>
    </Field>}

    {list.loading ? <PageLoader /> : list.error ? <ErrorPanel error={list.error} onRetry={list.reload} />
      : tab === 'customers' ? customers.length === 0 ? <EmptyState title="No customers found">Search by name, email or phone, or add a customer.</EmptyState>
        : <div className="adm-table-wrap"><table className="adm-table">
          <thead><tr><th>Name</th><th>Contact</th><th>Rental</th><th>Open reservations</th><th>Actions</th></tr></thead>
          <tbody>{customers.map((customer) => <tr key={customer.id}>
            <td data-label="Name"><strong>{customer.fullName}</strong> {customer.archivedAt && <StatusBadge status="archived" />}</td>
            <td data-label="Contact"><Contact customer={customer} /></td>
            <td data-label="Rental">{customer.activeRental ? `Active · Unit ${customer.activeRental.unitNumber}` : '—'}</td>
            <td data-label="Open reservations">{customer.openReservations}</td>
            <td data-label="Actions"><button type="button" className="adm-btn adm-btn-secondary adm-btn-sm" onClick={() => changeParam('open', customer.id)}>View profile</button></td>
          </tr>)}</tbody>
        </table></div>
      : rentals.length === 0 ? <EmptyState title="No rentals found">Active rentals appear here after move-in.</EmptyState>
        : rentals.map((rental) => <RentalSummary rental={rental} key={rental.id}>
          <button type="button" className="adm-btn adm-btn-secondary" onClick={() => changeParam('open', rental.customerId)}>{rental.customer.fullName}</button>
          {rentalActions(rental)}
        </RentalSummary>)}

    {selected && !activeAction && <Modal open variant="drawer" onClose={() => changeParam('open', null)} title={profile?.customer.fullName || 'Customer profile'}>
      {detail.error ? <ErrorPanel error={detail.error} onRetry={detail.reload} /> : !profile ? <PageLoader /> : <div className="adm-stack">
        <Contact customer={profile.customer} />
        {profile.customer.notes && <section><h3>Internal notes</h3><p>{profile.customer.notes}</p></section>}
        <div className="adm-toolbar">
          <button type="button" className="adm-btn adm-btn-secondary" onClick={() => openAction({ type: 'customer', customer: profile.customer })}>Edit customer</button>
          {!profile.customer.archivedAt && <Link className="adm-btn adm-btn-primary" to={`/admin/reservations?new=1&customerId=${selected}`}>Create reservation</Link>}
          <button type="button" className="adm-btn adm-btn-secondary" onClick={() => openAction({ type: profile.customer.archivedAt ? 'restore' : 'archive', customer: profile.customer })}>{profile.customer.archivedAt ? 'Restore' : 'Archive'}</button>
          {profile.customer.archivedAt && !profile.rentals.length && !profile.reservations.length &&
            <button type="button" className="adm-btn adm-btn-secondary" onClick={() => openAction({ type: 'delete', customer: profile.customer })}>Delete permanently</button>}
        </div>
        <h3>Reservations</h3>
        {profile.reservations.length ? <ul>{profile.reservations.map((reservation) => <li key={reservation.id}>
          <Link to={`/admin/reservations?open=${reservation.id}`}>{reservation.reference} · {reservation.requestedTypeName || reservation.requestedSize || 'Storage request'}</Link>{' '}
          <StatusBadge kind="reservation" status={reservation.status} />
        </li>)}</ul> : <p>No reservations yet.</p>}
        <h3>Rentals and payments</h3>
        {profile.rentals.length ? profile.rentals.map((rental) => <RentalSummary key={rental.id} rental={rental}>
          {rentalActions(rental)}
          {rental.payments.length ? <ul>{rental.payments.map((payment) => <li key={payment.id}>
            {formatMoney(payment.amountCents)} · {formatDate(payment.paidOn)} · {payment.status === 'void' ? 'Voided' : 'Verified'}{' '}
            {payment.status === 'verified' && <button type="button" className="adm-btn adm-btn-secondary adm-btn-sm" onClick={() => openAction({ type: 'void', payment })}>Void payment</button>}
          </li>)}</ul> : <p>No payments recorded.</p>}
        </RentalSummary>) : <p>No rentals yet.</p>}
      </div>}
    </Modal>}

    {confirmation ? <ConfirmDialog open title={confirmation[0]} message={confirmation[1]} confirmLabel={confirmation[0]}
      onClose={closeAction} onConfirm={() => save()} busy={busy}>{error && <Notice tone="error">{error}</Notice>}</ConfirmDialog>
      : activeAction && <CustomerForm key={activeAction.type} action={activeAction} busy={busy} error={error} onClose={closeAction} onSubmit={save} />}
  </div>
}
