import { useRef, useState } from 'react'
import { Plus, RotateCw, Trash2 } from 'lucide-react'
import { useCatalog } from '../lib/catalog'

const W = 14
const depths = [30, 35, 40, 45, 50, 80]

/* Typical footprints in feet, length along the unit first. */
const catalog = {
  van: { name: 'Work van', l: 19, w: 6.8, vehicle: true },
  trailer: { name: "18' trailer", l: 21, w: 7, vehicle: true },
  mower: { name: 'Mower', l: 6.6, w: 5 },
  pallet: { name: 'Pallet', l: 4, w: 3.4 },
  shelving: { name: 'Shelving', l: 12, w: 2 },
  bench: { name: 'Workbench', l: 8, w: 2.6 },
}

const presets = [
  ['Contractor', [['van', 2, 3.6], ['shelving', 24, 0.4], ['shelving', 24, 11.6], ['bench', 8, 11], ['pallet', 35.4, 5.3]]],
  ['Landscaper', [['trailer', 2, 3.5], ['mower', 25, 0.8], ['mower', 25, 8.2], ['pallet', 35, 1], ['pallet', 35, 5.3], ['pallet', 35, 9.6]]],
  ['Online seller', [['bench', 12, 5.7], ['shelving', 12, 0.4], ['shelving', 25.5, 0.4], ['shelving', 12, 11.6], ['shelving', 25.5, 11.6], ['pallet', 24, 5.3], ['pallet', 29, 5.3], ['pallet', 34, 5.3]]],
]

let nextId = 1
const make = (type, x, y) => ({ id: nextId++, type, x, y, turned: false })
const size = (i) => (i.turned ? { l: catalog[i.type].w, w: catalog[i.type].l } : catalog[i.type])
const overlaps = (a, b) => {
  const [p, q] = [size(a), size(b)]
  return a.x < b.x + q.l && b.x < a.x + p.l && a.y < b.y + q.w && b.y < a.y + p.w
}
const clamp = (item, depth) => {
  const { l, w } = size(item)
  return { ...item, x: Math.max(0, Math.min(depth - l, item.x)), y: Math.max(0, Math.min(W - w, item.y)) }
}

export default function SpacePlanner({ onInquire }) {
  const { units } = useCatalog()
  const [depth, setDepth] = useState(40)
  const [items, setItems] = useState(() => presets[0][1].map((p) => make(...p)))
  const [selected, setSelected] = useState(null)
  const [message, setMessage] = useState('')
  const svg = useRef(null)
  const drag = useRef(null)

  const current = items.find((i) => i.id === selected)
  const clashes = new Set(items.filter((a) => items.some((b) => a !== b && overlaps(a, b))).map((i) => i.id))
  const used = items.reduce((sum, i) => sum + catalog[i.type].l * catalog[i.type].w, 0)
  const free = Math.max(0, Math.round(depth * W - used))

  const update = (id, change) => setItems((all) => all.map((i) => (i.id === id ? clamp({ ...i, ...change(i) }, depth) : i)))

  function add(type) {
    const item = make(type, 0, 0)
    const { l, w } = size(item)
    for (let x = 0.5; x + l <= depth; x += 0.5) {
      for (let y = 0.4; y + w <= W; y += 0.4) {
        if (!items.some((i) => overlaps({ ...item, x, y }, i))) {
          setItems([...items, { ...item, x, y }])
          setSelected(item.id)
          setMessage('')
          return
        }
      }
    }
    setMessage(`No clear spot left for a ${catalog[type].name.toLowerCase()}. Move something or go deeper.`)
  }

  function remove(id) {
    setItems(items.filter((i) => i.id !== id))
    setSelected(null)
    setMessage('')
  }

  const toFeet = (e) => new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current.getScreenCTM().inverse())

  function grab(e, item) {
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = toFeet(e)
    drag.current = { id: item.id, dx: p.x - item.x, dy: p.y - item.y }
    setSelected(item.id)
    setMessage('')
  }
  function move(e) {
    const d = drag.current
    if (!d) return
    const p = toFeet(e)
    update(d.id, () => ({ x: p.x - d.dx, y: p.y - d.dy }))
  }
  function key(e, item) {
    const step = { ArrowLeft: [-0.5, 0], ArrowRight: [0.5, 0], ArrowUp: [0, -0.5], ArrowDown: [0, 0.5] }[e.key]
    if (step) update(item.id, (i) => ({ x: i.x + step[0], y: i.y + step[1] }))
    else if (e.key.toLowerCase() === 'r') update(item.id, (i) => ({ turned: !i.turned }))
    else if (e.key === 'Delete' || e.key === 'Backspace') remove(item.id)
    else return
    e.preventDefault()
  }

  function send() {
    const counts = Object.entries(Object.groupBy(items, (i) => i.type)).map(([t, list]) => `${list.length} × ${catalog[t].name.toLowerCase()}`)
    const unit = units.find((u) => u.category === 'commercial' && u.depths.includes(depth)) ?? units.find((u) => u.category === 'commercial')
    onInquire({ unitId: unit?.id, details: `Planned for 14' × ${depth}': ${counts.join(', ') || 'empty unit'}.` })
  }

  const status =
    message ||
    (clashes.size
      ? 'Some items overlap. Drag them apart or try a deeper unit.'
      : current
        ? `${catalog[current.type].name}, ${catalog[current.type].l}' × ${catalog[current.type].w}'`
        : 'Drag anything to move it.')

  return (
    <div id="planner" className="rounded-3xl bg-slate-2 p-5 sm:p-7 lg:p-9">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h3 className="text-2xl sm:text-3xl">Plan your space</h3>
          <p className="mt-2 text-white/75">Start from a layout, then drag things around to see what fits.</p>
        </div>
        <div className="-mx-5 flex gap-1.5 overflow-x-auto px-5 py-1 pr-16 [scrollbar-width:none] lg:mx-0 lg:px-1 lg:pr-1" role="group" aria-label="Starting layout">
          {presets.map(([label, list]) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                setDepth(40)
                setItems(list.map((p) => make(...p)))
                setSelected(null)
                setMessage('')
              }}
              className="pill pill-dark"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <svg ref={svg} viewBox={`-1 -.6 ${depth + 1.6} ${W + 1.2}`} className="mt-7 block w-full select-none" role="group" aria-label={`Floor plan, 14 by ${depth} feet`}>
        <rect x="0" y="0" width={depth} height={W} rx=".3" fill="#1c2023" onPointerDown={() => setSelected(null)} />
        {Array.from({ length: depth / 5 - 1 }, (_, i) => (
          <path key={i} d={`M${(i + 1) * 5} 0V${W}`} stroke="#3d4549" strokeWidth=".05" pointerEvents="none" />
        ))}
        <path d={`M0 1V0H${depth}V${W}H0V13`} fill="none" stroke="#fff" strokeWidth=".22" strokeLinejoin="round" pointerEvents="none" />
        <path d="M0 1V13" stroke="#cb2229" strokeWidth=".5" pointerEvents="none" />
        {items.map((i) => {
          const { l, w } = size(i)
          const { name, vehicle } = catalog[i.type]
          const clash = clashes.has(i.id)
          return (
            <g
              key={i.id}
              tabIndex={0}
              role="button"
              aria-label={`${name}. Arrow keys move it, R turns it, Delete removes it.`}
              transform={`translate(${i.x} ${i.y})`}
              onPointerDown={(e) => grab(e, i)}
              onPointerMove={move}
              onPointerUp={() => (drag.current = null)}
              onPointerCancel={() => (drag.current = null)}
              onFocus={() => setSelected(i.id)}
              onKeyDown={(e) => key(e, i)}
              className="planner-item cursor-grab touch-none active:cursor-grabbing"
            >
              <rect
                width={l}
                height={w}
                rx={vehicle ? 0.9 : 0.25}
                fill={clash ? '#cb2229' : vehicle ? '#f4f2ee' : '#7c878d'}
                stroke={selected === i.id ? '#fff' : 'none'}
                strokeWidth=".22"
              />
              {vehicle && (
                <rect
                  x={i.turned ? 0.8 : 3}
                  y={i.turned ? 3 : 0.8}
                  width={i.turned ? l - 1.6 : 1.6}
                  height={i.turned ? 1.6 : w - 1.6}
                  rx=".4"
                  fill={clash ? '#8d1218' : '#a9b0b3'}
                />
              )}
              <text
                x={l / 2 + (vehicle && !i.turned ? 1 : 0)}
                y={w / 2}
                dy=".35em"
                textAnchor="middle"
                fontSize=".72"
                fontWeight="600"
                fill={vehicle && !clash ? '#16191b' : '#fff'}
                transform={i.turned ? `rotate(90 ${l / 2} ${w / 2})` : undefined}
                className="hidden md:block"
                pointerEvents="none"
              >
                {name}
              </text>
            </g>
          )
        })}
      </svg>

      <div className="mt-4 flex min-h-11 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p aria-live="polite" className="text-[15px] font-medium">
          {status}
        </p>
        {current && (
          <div className="flex gap-1.5">
            <button type="button" onClick={() => update(current.id, (i) => ({ turned: !i.turned }))} className="pill pill-dark">
              <RotateCw size={15} aria-hidden="true" /> Turn
            </button>
            <button type="button" onClick={() => remove(current.id)} className="pill pill-dark">
              <Trash2 size={15} aria-hidden="true" /> Remove
            </button>
          </div>
        )}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_auto] lg:items-end">
        <div className="grid gap-5 sm:grid-cols-2">
          <div role="group" aria-label="Add an item">
            <p className="mb-2.5 text-sm text-white/75">Add</p>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(catalog).map(([type, c]) => (
                <button key={type} type="button" onClick={() => add(type)} className="pill pill-dark">
                  <Plus size={15} aria-hidden="true" /> {c.name}
                </button>
              ))}
            </div>
          </div>
          <div role="group" aria-label="Unit depth">
            <p className="mb-2.5 text-sm text-white/75">Unit depth</p>
            <div className="flex flex-wrap gap-1.5">
              {depths.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={d === depth}
                  onClick={() => {
                    setDepth(d)
                    setItems((all) => all.map((i) => clamp(i, d)))
                    setMessage('')
                  }}
                  className="pill pill-dark"
                >
                  {d}'
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="flex items-center justify-between gap-6">
          <p className="leading-tight tabular-nums">
            <span className="block font-display text-3xl font-semibold tracking-tight">{free}</span>
            <span className="text-sm text-white/75">sq ft of floor left</span>
          </p>
          <button type="button" onClick={send} className="btn btn-red">
            Send this plan
          </button>
        </div>
      </div>
    </div>
  )
}
