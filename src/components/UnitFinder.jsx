import { useCatalog } from '../lib/catalog'
import { kinds, recommend } from '../lib/finder'
import UnitPlan from './UnitPlan'

export default function UnitFinder({ need, onNeed, onReserve }) {
  const { units } = useCatalog()
  const { kind, length } = need
  const match = recommend(need, units)

  return (
    <div id="finder" className="grid gap-8 rounded-3xl bg-paper p-5 sm:p-8 lg:grid-cols-2 lg:gap-14 lg:p-10">
      <div>
        <h3 className="text-2xl">Find your size</h3>
        <div className="mt-5 flex flex-wrap gap-1.5" role="group" aria-label="What are you storing?">
          {kinds.map((k) => (
            <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => onNeed({ ...need, kind: k.id })} className="pill pill-white">
              {k.label}
            </button>
          ))}
        </div>
        <label className="mt-7 block">
          <span className="flex items-baseline justify-between gap-4">
            <span className="text-[15px] text-muted">Length of the longest item</span>
            <output className="font-display text-3xl font-semibold tracking-tight tabular-nums">{length} ft</output>
          </span>
          <input
            type="range"
            min="5"
            max="80"
            value={length}
            onChange={(e) => onNeed({ ...need, length: +e.target.value })}
            aria-valuetext={`${length} feet`}
            className="mt-2 h-8 w-full"
          />
        </label>
      </div>
      <div className="flex flex-col justify-between gap-6">
        {match ? (
          <>
            <UnitPlan unit={match.unit} depth={match.depth} itemLength={length} />
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div aria-live="polite">
                <p className="font-display text-2xl font-semibold tracking-tight">{match.title}</p>
                <p className="mt-1 text-[15px] text-muted">{match.note}</p>
              </div>
              <button type="button" onClick={() => onReserve(match.unit.id)} className="btn btn-red shrink-0">
                Check this size
              </button>
            </div>
          </>
        ) : (
          <div className="my-auto" aria-live="polite">
            <p className="font-display text-2xl font-semibold tracking-tight">Let’s talk it through</p>
            <p className="mt-1 mb-5 text-[15px] text-muted">
              Our deepest unit is 80 feet, so that would be tight. Send us the details and we’ll work out what’s possible.
            </p>
            <button type="button" onClick={() => onReserve()} className="btn btn-red">
              Send the details
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
