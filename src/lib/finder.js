import { units as staticUnits } from '../data/site'

const MARGIN = 2 // feet of breathing room beyond the item itself
const MAX = 80

export const kinds = [
  { id: 'commercial', label: 'Business gear', typical: 36 },
  { id: 'boat-rv', label: 'Boat or RV, inside', typical: 28 },
  { id: 'parking', label: 'Vehicle, outside', typical: 24 },
  { id: 'vault', label: 'Household items', typical: 8 },
]

/* Business words win over vehicle words, so "work truck and tools" is read as a business. */
const vocabulary = [
  ['commercial', /business|commercial|warehouse|contractor|tool|inventory|landscap|equipment|pallet|stock|shop|work\s?(van|truck)|mower|plumb|electrician|hvac|e-?commerce/i],
  ['parking', /outside|outdoor|open|parking|\bpark\b|semi|\bcars?\b|\btrucks?\b|trailer(?!.*(camp|travel))/i],
  ['boat-rv', /boat|\brvs?\b|motorhome|camper|travel trailer|fifth|jet\s?ski|pontoon|airstream|\bvan\b/i],
  ['vault', /house|apartment|furniture|bedroom|boxes|couch|sofa|record|season|moving|garage|household/i],
]

/* Turns "28 ft travel trailer" into { kind, length }. Returns null when nothing is recognised. */
export function parseNeed(text) {
  const isTravelTrailer = /travel trailer|camping trailer/i.test(text)
  const kind = isTravelTrailer && !/outside|outdoor|open/i.test(text) ? 'boat-rv' : vocabulary.find(([, re]) => re.test(text))?.[0]
  const unitSize = text.match(/\b(?:8|14)\s*(?:'|’|ft)?\s*(?:x|×|by)\s*(\d{2})/i)
  const feet = text.match(/(\d{1,3})\s*-?\s*(?:ft|feet|foot|'|’)/i) ?? text.match(/\b(\d{2,3})\b/)
  if (!kind && !unitSize && !feet) return null

  const resolved = kind ?? (unitSize?.[1] === '20' ? 'vault' : unitSize ? 'commercial' : 'boat-rv')
  const typical = kinds.find((k) => k.id === resolved).typical
  const length = unitSize ? unitSize[1] - MARGIN : feet ? +feet[1] : typical
  return { kind: resolved, length: Math.min(MAX, Math.max(5, length)) }
}

export function recommend({ kind, length }, units = staticUnits) {
  const inCategory = (c) => units.filter((u) => u.category === c)
  const enclosed = (c) =>
    inCategory(c)
      .flatMap((unit) => unit.depths.map((depth) => ({ unit, depth })))
      .sort((a, b) => a.depth - b.depth)
      .find((o) => o.depth >= length + MARGIN)

  if (kind === 'parking') {
    if (length <= 40) {
      return { unit: inCategory('parking')[0], depth: 40, title: 'An open parking spot', note: "Outside spots take vehicles up to 40' long." }
    }
    const hit = enclosed('boat-rv')
    return hit && { ...hit, title: `A 14' × ${hit.depth}' enclosed unit`, note: "Too long for our 40' outside spots, but it fits indoors." }
  }
  if (kind === 'vault' && length + MARGIN <= 20) {
    return { unit: inCategory('vault')[0], depth: 20, title: "An 8' × 20' vault", note: "8' ceilings, so there’s room to stack boxes and furniture." }
  }
  const hit = enclosed(kind === 'vault' ? 'commercial' : kind)
  return hit && { ...hit, title: `A 14' × ${hit.depth}' enclosed unit`, note: "12' wide × 14' tall door, power and a concrete floor." }
}
