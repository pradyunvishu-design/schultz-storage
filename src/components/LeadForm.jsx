import { useEffect, useId, useRef, useState } from 'react'
import { CircleCheck, Mail, Phone } from 'lucide-react'
import { unitLabel } from '../data/site'
import { useCatalog } from '../lib/catalog'
import { leadMailto, newIdempotencyKey, submitLead, validateLead } from '../lib/leads'

function Field({ label, error, optional, children }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">
        {label}
        {optional && <span className="font-normal text-muted"> (optional)</span>}
      </label>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': error ? `${id}-error` : undefined })}
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-sm font-medium text-sign">
          {error}
        </p>
      )}
    </div>
  )
}

function Result({ lead, delivery, business }) {
  const ref = useRef(null)
  useEffect(() => ref.current?.focus({ preventScroll: true }), [])
  const first = lead.name.trim().split(/\s+/)[0]
  const delivered = delivery.delivered

  return (
    <div ref={ref} tabIndex={-1} role="status" className="rise outline-none" data-testid="lead-result">
      <CircleCheck size={32} className="text-door" aria-hidden="true" />
      <p className="mt-3 font-display text-xl font-semibold tracking-tight">
        {delivered
          ? delivery.kind === 'waitlist'
            ? `Thanks, ${first}. You’re on the waitlist.`
            : `Thanks, ${first}. We have your request.`
          : `Thanks, ${first}. Your request is ready.`}
      </p>
      <dl className="mt-4 grid gap-1.5 text-[15px]">
        {[
          ['Looking for', lead.need],
          ['Reach you at', lead.contact],
          delivery.reference && ['Reference', delivery.reference],
        ]
          .filter(Boolean)
          .map(([k, v]) => (
            <div key={k} className="grid grid-cols-[96px_1fr] gap-3">
              <dt className="text-muted">{k}</dt>
              <dd className="font-medium break-words">{v}</dd>
            </div>
          ))}
      </dl>
      {delivered ? (
        <p className="mt-4 leading-relaxed text-muted">
          {delivery.message || 'We’ll confirm what’s open and get back to you.'} In a hurry? Call {business.phone}.
        </p>
      ) : (
        <>
          <p className="mt-4 text-[15px] leading-relaxed text-muted">Send it as an email, or call and we’ll check right away.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <a href={leadMailto(lead)} className="btn btn-red flex-1">
              <Mail size={17} aria-hidden="true" /> Email request
            </a>
            <a href={business.phoneHref} className="btn btn-soft flex-1">
              <Phone size={17} aria-hidden="true" /> Call
            </a>
          </div>
        </>
      )}
    </div>
  )
}

/*
 * needAs: 'text' = free text, 'select' = pick a unit type.
 * detailsLabel adds an optional free-text field.
 */
export default function LeadForm({ source, unitId = '', details = '', needAs = 'select', detailsLabel, submitLabel = 'Send request', onDone }) {
  const { units, business } = useCatalog()
  const preset = units.find((u) => u.id === unitId)
  const [values, setValues] = useState({ name: '', contact: '', need: preset ? unitLabel(preset) : '', preferredMoveInDate: '', details })
  const [errors, setErrors] = useState({})
  const [state, setState] = useState('idle') // idle | sending | failed | { delivered, ... }
  const [failure, setFailure] = useState('')
  const form = useRef(null)
  const idempotencyKey = useRef(null)

  // If live availability changes while the modal is open, keep a preset label in sync only when untouched.
  useEffect(() => {
    if (!preset) return
    setValues((current) => (current.need ? current : { ...current, need: unitLabel(preset) }))
  }, [preset])

  const set = (key) => (e) => {
    idempotencyKey.current = null // a changed request is a new request
    setValues({ ...values, [key]: e.target.value })
    if (errors[key]) setErrors({ ...errors, [key]: undefined })
  }

  async function onSubmit(e) {
    e.preventDefault()
    const found = validateLead(values)
    setErrors(found)
    const firstBad = ['name', 'contact', 'need'].find((k) => found[k])
    if (firstBad) {
      form.current.elements[firstBad].focus()
      return
    }
    setState('sending')
    setFailure('')
    if (!idempotencyKey.current) idempotencyKey.current = newIdempotencyKey()
    const selected = units.find((u) => unitLabel(u) === values.need.trim())
    try {
      const result = await submitLead({
        ...values,
        source,
        unitTypeId: selected?.id || null,
        idempotencyKey: idempotencyKey.current,
      })
      setState(result)
      onDone?.()
    } catch (error) {
      setFailure(error?.message || '')
      setState('failed')
    }
  }

  if (typeof state === 'object') return <Result lead={values} delivery={state} business={business} />

  return (
    <form ref={form} onSubmit={onSubmit} noValidate className="grid gap-4" data-source={source}>
      <Field label="Name" error={errors.name}>
        {(p) => <input {...p} name="name" autoComplete="name" className="field" value={values.name} onChange={set('name')} />}
      </Field>
      <Field label="Phone or email" error={errors.contact}>
        {(p) => <input {...p} name="contact" className="field" value={values.contact} onChange={set('contact')} />}
      </Field>
      <Field label={needAs === 'select' ? 'Unit type needed' : "What you’re storing or unit size"} error={errors.need}>
        {(p) =>
          needAs === 'select' ? (
            <select {...p} name="need" className="field" value={values.need} onChange={set('need')}>
              <option value="">Choose a unit type</option>
              {units.map((u) => (
                <option key={u.id}>{unitLabel(u)}</option>
              ))}
              <option>Not sure yet</option>
            </select>
          ) : (
            <input {...p} name="need" placeholder="28 ft travel trailer, or 14 × 40" className="field" value={values.need} onChange={set('need')} />
          )
        }
      </Field>
      <Field label="Preferred move-in date" optional>
        {(p) => <input {...p} name="preferredMoveInDate" type="date" className="field" value={values.preferredMoveInDate} onChange={set('preferredMoveInDate')} />}
      </Field>
      {detailsLabel && (
        <Field label={detailsLabel} optional>
          {(p) => <textarea {...p} name="details" rows={3} className="field resize-y" value={values.details} onChange={set('details')} />}
        </Field>
      )}
      {state === 'failed' && (
        <p role="alert" className="text-[15px] font-medium text-sign">
          {failure || 'That didn’t go through.'} Try again, or{' '}
          <a href={leadMailto(values)} className="underline">
            send it by email
          </a>
          .
        </p>
      )}
      <button type="submit" className="btn btn-red w-full" disabled={state === 'sending'}>
        {state === 'sending' ? 'Sending' : submitLabel}
      </button>
    </form>
  )
}
