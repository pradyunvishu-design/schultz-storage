import { useEffect, useRef, useState } from 'react'
import { MessageSquareText, SendHorizontal, X } from 'lucide-react'
import { answerQuestion, suggestions } from '../lib/assistant'
import { useCatalog } from '../lib/catalog'
import LeadForm from './LeadForm'

const welcome = {
  from: 'bot',
  text: 'Hi. Ask me about unit sizes, door height, power, business use or gate access. I can also set up a callback.',
}

export default function Assistant() {
  const { units } = useCatalog()
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([welcome])
  const [draft, setDraft] = useState('')
  const [typing, setTyping] = useState(false)
  const [compact, setCompact] = useState(false)
  const log = useRef(null)
  const input = useRef(null)
  const launcher = useRef(null)
  const timer = useRef(null)

  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true })
  }, [open])
  useEffect(() => () => clearTimeout(timer.current), [])
  // Full label in the hero, icon only once people are reading further down.
  useEffect(() => {
    const onScroll = () => setCompact(window.scrollY > 420)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useEffect(() => {
    // Bring the latest question to the top so it stays visible above the answer and form.
    const el = log.current
    if (!el || messages.length < 2) return
    const last = [...el.querySelectorAll('[data-from=user]')].at(-1)
    el.scrollTo({ top: typing ? el.scrollHeight : last.offsetTop - el.offsetTop - 16, behavior: 'smooth' })
  }, [messages, typing])

  function close() {
    setOpen(false)
    requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }))
  }

  function ask(text) {
    const question = text.trim()
    if (!question || typing) return
    setDraft('')
    setMessages((m) => [...m, { from: 'user', text: question }])
    setTyping(true)
    timer.current = setTimeout(() => {
      setTyping(false)
      setMessages((m) => [...m, { from: 'bot', ...answerQuestion(question, units) }])
    }, 650)
  }

  const lastLead = messages.findLastIndex((m) => m.lead)

  if (!open) {
    return (
      <button
        ref={launcher}
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Ask about units and availability"
        style={{ viewTransitionName: 'assistant' }}
        className="group on-dark fixed right-4 bottom-[88px] z-30 flex min-h-12 items-center rounded-full bg-ink ring-1 ring-white/25 px-4 text-[15px] font-semibold text-white shadow-lg transition-colors hover:bg-slate-2 md:right-6 md:bottom-6 md:min-h-14 md:px-5"
      >
        <MessageSquareText size={20} aria-hidden="true" />
        <span
          className={`grid transition-[grid-template-columns] duration-300 group-hover:grid-cols-[1fr] group-focus-visible:grid-cols-[1fr] ${compact ? 'grid-cols-[0fr]' : 'grid-cols-[1fr]'}`}
        >
          <span className="overflow-hidden whitespace-nowrap">
            <span className="pl-2.5 md:hidden">Ask</span>
            <span className="hidden pl-2.5 md:inline">Ask About Units & Availability</span>
          </span>
        </span>
      </button>
    )
  }

  return (
    <section
      role="dialog"
      aria-label="Storage assistant"
      onKeyDown={(e) => e.key === 'Escape' && close()}
      className="rise fixed inset-x-0 bottom-0 z-40 flex h-[min(660px,88dvh)] flex-col overflow-hidden rounded-t-3xl bg-white ring-1 ring-black/10 md:rounded-3xl shadow-2xl md:inset-x-auto md:right-6 md:bottom-6 md:h-[min(660px,calc(100dvh-7rem))] md:w-[410px]"
    >
      <header className="on-dark flex items-center justify-between bg-slate py-3 pr-2 pl-5 text-white">
        <div>
          <h2 className="text-lg tracking-tight">Storage assistant</h2>
          <p className="text-sm text-white/75">Automated answers, 24/7</p>
        </div>
        <button type="button" onClick={close} aria-label="Close assistant" className="grid size-11 place-items-center rounded-full hover:bg-slate-2">
          <X />
        </button>
      </header>

      <div ref={log} className="flex-1 overflow-y-auto overscroll-contain p-4" role="log" aria-live="polite">
        <div className="grid gap-3">
          {messages.map((m, i) => (
            <div key={i} data-from={m.from} className="rise grid gap-3">
              <p
                className={`max-w-[88%] rounded-2xl px-4 py-3 text-[15px] leading-relaxed ${
                  m.from === 'user' ? 'justify-self-end bg-ink text-white' : 'justify-self-start bg-paper'
                }`}
              >
                {m.text}
              </p>
              {i === lastLead && (
                <div className="rounded-2xl border border-line p-4">
                  <p className="mb-3 font-display font-semibold">Get a callback</p>
                  <LeadForm source="assistant" unitId={m.need} submitLabel="Request a callback" />
                </div>
              )}
            </div>
          ))}
          {typing && (
            <p className="typing flex w-fit gap-1.5 rounded-2xl bg-paper px-4 py-4" aria-label="Typing">
              <i className="size-1.5 rounded-full bg-ink" />
              <i className="size-1.5 rounded-full bg-ink" />
              <i className="size-1.5 rounded-full bg-ink" />
            </p>
          )}
          {messages.length === 1 && !typing && (
            <div className="grid justify-items-start gap-2 pt-1">
              {suggestions.map((s) => (
                <button key={s} type="button" onClick={() => ask(s)} className="pill pill-soft">
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          ask(draft)
        }}
        className="flex gap-2 border-t border-line p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        <label htmlFor="assistant-input" className="sr-only">
          Ask a question
        </label>
        <input
          id="assistant-input"
          ref={input}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Ask a question"
          autoComplete="off"
          className="field"
        />
        <button type="submit" aria-label="Send question" className="btn btn-red px-3.5">
          <SendHorizontal size={20} aria-hidden="true" />
        </button>
      </form>
    </section>
  )
}
