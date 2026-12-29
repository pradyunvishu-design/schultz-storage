export const business = {
  name: 'Schultz Storage',
  street: '6630 FM 359',
  cityLine: 'Richmond, TX 77406',
  phone: '281-415-6398',
  phoneHref: 'tel:+12814156398',
  email: 'schultzstorage@outlook.com',
  directions: 'https://www.google.com/maps/dir/?api=1&destination=6630+FM+359,+Richmond,+TX+77406',
  mapEmbed: 'https://www.google.com/maps?q=6630+FM+359,+Richmond,+TX+77406&z=12&output=embed',
  // Existing SiteLink tenant portal, carried over from the current website.
  tenantPortal:
    'https://www.smdservers.net/SLWebSiteTemplate_V2/login.aspx?sCorpCode=8VtpwpxlJe8ryPg22izolg==&sLocationCode=F3e81MY3f4IcaovtqM7F3w==&1=1',
}

export const nav = [
  ['Commercial Space', '#commercial'],
  ['Units & Sizes', '#units'],
  ['Amenities', '#amenities'],
  ['Location', '#location'],
  ['FAQ', '#faq'],
]

export const categories = [
  { id: 'all', label: 'All' },
  { id: 'commercial', label: 'Commercial Warehouse' },
  { id: 'boat-rv', label: 'Enclosed Boat & RV' },
  { id: 'vault', label: 'Self Storage Vaults' },
  { id: 'parking', label: 'Open Parking' },
]

export const statuses = {
  available: { label: 'Available', action: 'Reserve this unit' },
  limited: { label: 'Limited Availability', action: 'Reserve this unit' },
  waitlist: { label: 'Join Waitlist', action: 'Join the waitlist' },
  call: { label: 'Call for Pricing', action: 'Request pricing' },
}

const enclosedSpecs = [
  ['Door', "12'W × 14'H roll-up"],
  ['Power', 'Lights and electricity'],
  ['Floor', 'Concrete'],
]

/*
 * The single source of truth for units: cards, finder, forms and the assistant all read it.
 * To change availability, edit `status` (limited | waitlist | call).
 * For a SiteLink sync, map each unit type to `sitelinkId` and overwrite `status` from the feed.
 */
export const units = [
  {
    id: 'commercial-40',
    sitelinkId: null,
    category: 'commercial',
    name: 'Commercial Warehouse',
    dims: "14' × 40'",
    width: 14,
    depths: [40],
    area: '560 sq ft',
    status: 'limited',
    contents: 'van',
    specs: enclosedSpecs,
    fit: 'Contractors and trades, a work truck plus racking, tools and stock',
  },
  {
    id: 'commercial-30',
    sitelinkId: null,
    category: 'commercial',
    name: 'Commercial Warehouse',
    dims: "14' × 30' or 35'",
    width: 14,
    depths: [30, 35],
    area: '420 to 490 sq ft',
    status: 'waitlist',
    contents: 'pallets',
    specs: enclosedSpecs,
    fit: 'Online sellers, inventory overflow, equipment and job materials',
  },
  {
    id: 'commercial-45',
    sitelinkId: null,
    category: 'commercial',
    name: 'Commercial Warehouse',
    dims: "14' × 45' or 50'",
    width: 14,
    depths: [45, 50],
    area: '630 to 700 sq ft',
    status: 'waitlist',
    contents: 'trailer',
    specs: enclosedSpecs,
    fit: 'Landscapers and crews with a truck, a trailer and equipment',
  },
  {
    id: 'commercial-80',
    sitelinkId: null,
    category: 'commercial',
    name: 'Commercial Warehouse',
    dims: "14' × 80'",
    width: 14,
    depths: [80],
    area: '1,120 sq ft',
    status: 'call',
    contents: 'fleet',
    specs: enclosedSpecs,
    fit: 'Growing operations, several vehicles or bulk inventory',
  },
  {
    id: 'boat-rv-40',
    sitelinkId: null,
    category: 'boat-rv',
    name: 'Enclosed Boat & RV',
    dims: "14' × 30' to 40'",
    width: 14,
    depths: [30, 35, 40],
    area: '420 to 560 sq ft',
    status: 'limited',
    contents: 'boat',
    photo: { src: '/images/enclosed-boat-800.webp', alt: 'Pickup backing a center console boat into an enclosed unit' },
    specs: enclosedSpecs,
    fit: 'Boats on trailers, travel trailers and camper vans',
  },
  {
    id: 'boat-rv-80',
    sitelinkId: null,
    category: 'boat-rv',
    name: 'Enclosed Boat & RV',
    dims: "14' × 45' to 80'",
    width: 14,
    depths: [45, 50, 80],
    area: '630 to 1,120 sq ft',
    status: 'waitlist',
    contents: 'rv',
    photo: { src: '/images/unit-row-800.webp', alt: 'Row of enclosed units with tall green roll-up doors' },
    specs: enclosedSpecs,
    fit: 'Motorhomes, fifth wheels and large boats with the tow vehicle',
  },
  {
    id: 'vault',
    sitelinkId: null,
    category: 'vault',
    name: 'Self Storage Vault',
    dims: "8' × 20'",
    width: 8,
    depths: [20],
    area: '160 sq ft',
    status: 'call',
    contents: 'household',
    photo: { src: '/images/vaults-900.webp', alt: 'White self storage vaults on the Schultz Storage property' },
    specs: [
      ['Interior', "8'W × 8'H × 20'L"],
      ['Count', '36 vaults in total'],
      ['Access', '24/7 gate'],
    ],
    fit: 'Household items, furniture, seasonal goods, tools and business records',
  },
  {
    id: 'parking',
    sitelinkId: null,
    category: 'parking',
    name: 'Open Parking',
    dims: "Up to 40' long",
    width: 12,
    depths: [40],
    area: 'Outside spot',
    status: 'call',
    contents: 'rv',
    open: true,
    photo: { src: '/images/open-parking-700.webp', alt: 'Motorhomes and travel trailers parked in outside spots' },
    specs: [
      ['Clearance', 'Open air, no height limit'],
      ['Lanes', 'Wide, easy to maneuver'],
      ['Access', '24/7 gate'],
    ],
    fit: 'Boats, RVs, trailers, cars and commercial trucks',
  },
]

export const unitLabel = (u) => `${u.name}, ${u.dims}`

export const faqs = [
  [
    'Can I run my business out of a unit?',
    'Yes. Our 14-foot-wide enclosed units are used for inventory, equipment and day-to-day operations. They have concrete floors, lights and electricity. Tell us what you do when you call and we will point you to the right depth.',
  ],
  [
    'Will my RV or boat fit?',
    "Enclosed units have a roll-up door 12 feet wide and 14 feet tall, and come in depths from 30 to 80 feet. Measure your total length with the hitch, outboard and ladder included. If you’re close to a limit, call us before you tow it over.",
  ],
  [
    'What is the difference between open and enclosed storage?',
    'Open parking is an outside spot for anything up to 40 feet long. It costs less and is quick to pull in and out of. An enclosed unit puts a locked door, walls and a roof around your vehicle, which protects it from weather, dust and theft.',
  ],
  [
    'Do the units have power?',
    'Enclosed 14-foot units include interior lights and electricity. If you need more than that, additional power is available for an extra fee.',
  ],
  [
    'What can I keep in a self storage vault?',
    'Household items, furniture, seasonal goods, tools and business records all work well. Each vault is 8 feet wide, 8 feet high and 20 feet long.',
  ],
  [
    'When can I get to my unit?',
    'Any time. Customers have secure gate access 24 hours a day, every day, and the property is lit for early mornings and late nights.',
  ],
  [
    'Do you take large trucks and trailers?',
    'Yes. Outside spots hold commercial trucks and trailers up to 40 feet long, and the lanes are wide enough to turn and back in.',
  ],
  [
    'How do I find out what is open today?',
    'Call 281-415-6398 or send a request from this page. If the size you want is full, we will add you to the waitlist.',
  ],
]
