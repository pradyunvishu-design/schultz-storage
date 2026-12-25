import { statuses, units } from '../data/site.js'

const status = (id) => statuses[units.find((u) => u.id === id).status].label.toLowerCase()

export const suggestions = [
  "Is a 14×40 good for a business?",
  'How tall are the doors?',
  'Is there power?',
  'Can I get in at night?',
]

/* First match wins, so narrower questions sit above broader ones. `need` pre-fills the callback form. */
const intents = [
  {
    test: /pric|cost|\brates?\b|how much|\$|deposit|month/i,
    answer: () =>
      "Pricing depends on the unit and depth, so we quote it directly. Call 281-415-6398, or leave your details and we’ll get back to you.",
    lead: true,
  },
  {
    test: /tall|height|high|clearance|door|fit/i,
    answer: () =>
      "Enclosed units have a roll-up door 12' wide × 14' tall, and the unit itself is 14' wide. Depths run from 30' to 80'. Measure your full length, including the hitch.",
  },
  {
    test: /14\s*(?:'|ft|feet)?\s*(?:x|×|by)\s*40/i,
    answer: () =>
      `Yes. A 14' × 40' gives your business 560 sq ft with a concrete floor, power, a 12' × 14' door and 24/7 access. It’s marked “${status('commercial-40')}”, so leave your details and we’ll confirm what’s open.`,
    lead: true,
    need: 'commercial-40',
  },
  {
    test: /power|electric|outlet|plug|light|volt|amp/i,
    answer: () =>
      'Enclosed 14-foot units come with interior lights and electricity. Additional power is available for an extra fee.',
  },
  {
    test: /business|commercial|warehouse|contractor|landscap|shop|inventory|e-?commerce|office|trade/i,
    answer: () =>
      "Yes, businesses are welcome. Commercial units are 14' wide and 30', 35', 40', 45', 50' or 80' deep, with concrete floors, power and a 12' × 14' door.",
    lead: true,
    need: 'commercial-40',
  },
  {
    test: /24|night|\bhours?\b|access|\blate\b|early|weekend|when.*open|gate/i,
    answer: () => 'Yes. Customers have secure gate access 24 hours a day, every day, and the property is well lit.',
  },
  {
    test: /secur|camera|surveil|safe|theft/i,
    answer: () => 'The property has a secure access gate, digital surveillance and lighting throughout.',
  },
  {
    test: /boat|\brvs?\b|motorhome|camper|fifth/i,
    answer: () =>
      "You can go enclosed or outside. Enclosed units are 14' wide and 30' to 80' deep with a 14' tall door and power. Outside spots take anything up to 40' long.",
    lead: true,
    need: 'boat-rv-40',
  },
  {
    test: /outside|outdoor|open (?:park|stor|spot)|park|truck|trailer/i,
    answer: () => "Outside spots hold boats, RVs, trailers, cars and commercial trucks up to 40' long.",
    lead: true,
    need: 'parking',
  },
  {
    test: /vault|self|household|furniture|small|8\s*(?:x|×|by)/i,
    answer: () =>
      "Self storage vaults are 8' wide × 8' high × 20' long. There are 36 in total, and they suit furniture, seasonal goods, tools and records.",
    lead: true,
    need: 'vault',
  },
  {
    test: /size|dimension|deep|wide|big|large/i,
    answer: () =>
      "Enclosed units are 14' wide and 30', 35', 40', 45', 50' or 80' deep. Vaults are 8' × 8' × 20'. Outside spots go up to 40' long.",
  },
  {
    test: /wash|\bair\b|tire|restroom|bathroom|amenit/i,
    answer: () => 'On site you have a wash bay, an air station for tires and a customer restroom.',
  },
  {
    test: /where|address|location|direction|katy|fulshear|rosenberg|richmond/i,
    answer: () =>
      "We’re at 6630 FM 359, Richmond, TX 77406, serving Richmond, Fulshear, Katy, Rosenberg and the rest of Fort Bend County.",
  },
  {
    test: /avail|open|reserve|wait|vacan|rent|book|tour|call|talk|person|human/i,
    answer: () => "Leave your details below and we’ll call you back, or reach us now at 281-415-6398.",
    lead: true,
  },
]

export function answerQuestion(text) {
  const hit = intents.find((i) => i.test.test(text))
  if (!hit && /^\s*(hi|hello|hey|good (morning|afternoon|evening))\b/i.test(text)) {
    return {
      text: "Hi. I can help with unit sizes, door height, power, business use, gate access, and how to check what’s open. Call 281-415-6398 if you want the office.",
    }
  }
  if (!hit) {
    return {
      text: "I don’t have an answer for that one. Leave your details and someone from Schultz Storage will, or call 281-415-6398.",
      lead: true,
    }
  }
  return { text: hit.answer(), lead: !!hit.lead, need: hit.need }
}

/* Ask the server first. If Gemma is not configured, or the route is missing, use the facility answers. */
export async function askAssistant(messages) {
  const question = messages.at(-1)?.text || ''
  try {
    const res = await fetch('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: messages.map((message) => ({
          role: message.from === 'user' ? 'user' : 'assistant',
          text: message.text,
        })),
      }),
    })
    if (!res.ok) throw new Error('assistant unavailable')
    const data = await res.json()
    if (!data?.text) throw new Error('empty answer')
    return { text: data.text, lead: !!data.lead, need: data.need || undefined }
  } catch {
    return answerQuestion(question)
  }
}
