import { z } from 'zod'
import { HttpError } from './http.js'

const trimmed = (max) => z.string().trim().max(max)
const optionalText = (max) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null))
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date (YYYY-MM-DD).')
const email = z.string().trim().toLowerCase().email('Enter a valid email address.').max(254)
const optionalEmail = z.union([z.literal(''), z.string().trim().toLowerCase().email('Enter a valid email address.').max(254)]).optional().transform((v) => v || null)

export function parse(schema, data) {
  const result = schema.safeParse(data)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  const path = issue?.path?.length ? `${issue.path.join('.')}: ` : ''
  throw new HttpError(400, 'validation_error', `${path}${issue?.message || 'Check the highlighted fields.'}`, {
    fields: Object.fromEntries((result.error.issues || []).slice(0, 20).map((i) => [i.path.join('.') || '_', i.message])),
  })
}

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{2,31}$/, 'Username must be 3–32 characters using letters, numbers, dots, dashes or underscores.')

export const loginSchema = z.object({
  username: usernameSchema,
  password: z.string().min(1, 'Enter your password.').max(256),
})

export const setupSchema = z.object({
  token: z.string().min(20).max(200),
  username: usernameSchema,
  password: z.string().min(1).max(256),
})

export const mfaCodeSchema = z.object({
  factorId: z.string().min(1).max(120),
  code: z.string().trim().min(6).max(32),
})

export const mfaSetupPasswordSchema = z.object({
  password: z.string().min(1, 'Enter your password.').max(256),
})

export const recoveryCodeSchema = z.object({ code: z.string().trim().min(6).max(32) })
export const forgotPasswordSchema = z.object({ email: emailSchema() })
export const resetPasswordSchema = z.object({ tokenHash: z.string().min(10).max(500), password: z.string().min(1).max(256) })
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(256), newPassword: z.string().min(1).max(256) })

function emailSchema() {
  return z.string().trim().toLowerCase().email('Enter a valid email address.').max(254)
}

export const publicReservationSchema = z
  .object({
    fullName: trimmed(120).min(2, 'Enter your full name.'),
    email: optionalEmail,
    phone: optionalText(40),
    unitTypeId: optionalText(80),
    requestedSize: optionalText(160),
    preferredMoveInDate: z.union([z.literal(''), dateString]).optional().transform((v) => v || null),
    message: optionalText(2000),
    source: optionalText(40),
    idempotencyKey: z.string().uuid(),
  })
  .superRefine((value, ctx) => {
    const digits = (value.phone || '').replace(/\D/g, '')
    if (!value.email && digits.length < 10) {
      ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Enter a 10-digit phone number or an email address.' })
    }
    if (value.phone && digits.length > 0 && (digits.length < 10 || digits.length > 15)) {
      ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Enter a valid phone number.' })
    }
  })

export const trackSchema = z.object({
  event: z.enum(['page_view', 'listing_view']),
  path: z.string().max(200).optional().default('/'),
  listingId: optionalText(80),
})

export const unitStatuses = ['available', 'occupied', 'maintenance', 'archived']

export const unitSchema = z.object({
  unitNumber: trimmed(40).min(1, 'Enter a unit number.').max(40),
  categoryId: z.string().trim().min(1).max(40),
  unitTypeId: z.string().trim().min(1).max(80),
  exactSize: optionalText(80),
  widthFt: z.number().positive().max(500).optional().nullable(),
  depthFt: z.number().positive().max(5000).optional().nullable(),
  monthlyPriceCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
  status: z.enum(['available', 'maintenance']).optional().default('available'),
  notes: optionalText(2000),
})

export const unitPatchSchema = z.object({
  unitNumber: trimmed(40).min(1).max(40).optional(),
  categoryId: z.string().trim().min(1).max(40).optional(),
  unitTypeId: z.string().trim().min(1).max(80).optional(),
  exactSize: optionalText(80),
  widthFt: z.number().positive().max(500).optional().nullable(),
  depthFt: z.number().positive().max(5000).optional().nullable(),
  monthlyPriceCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
  notes: optionalText(2000),
})

export const unitStatusSchema = z.object({ status: z.enum(['available', 'maintenance']) })
export const unitImportSchema = z.object({ rows: z.array(unitSchema).min(1, 'Add at least one row to import.').max(1000) })

export const customerCreateSchema = z
  .object({
    fullName: trimmed(120).min(2, 'Enter the customer’s name.'),
    email: optionalEmail,
    phone: optionalText(40),
    notes: optionalText(2000),
  })
  .superRefine((value, ctx) => {
    const digits = (value.phone || '').replace(/\D/g, '')
    if (!value.email && digits.length < 10) {
      ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Enter a 10-digit phone number or an email address.' })
    }
  })

export const customerPatchSchema = z.object({
  fullName: trimmed(120).min(2).optional(),
  email: optionalEmail.optional(),
  phone: optionalText(40).optional(),
  notes: optionalText(2000).optional(),
  archived: z.boolean().optional(),
})

export const reservationCreateSchema = z
  .object({
    customerId: z.string().uuid().optional().nullable(),
    customer: customerCreateSchema.optional().nullable(),
    kind: z.enum(['reservation', 'inquiry', 'waitlist']).optional().default('reservation'),
    requestedUnitTypeId: optionalText(80),
    requestedSize: optionalText(160),
    preferredMoveInDate: z.union([z.literal(''), dateString]).optional().transform((v) => v || null),
    message: optionalText(2000),
    source: optionalText(40).default('phone'),
    adminNotes: optionalText(2000),
  })
  .superRefine((value, ctx) => {
    if (!value.customerId && !value.customer) {
      ctx.addIssue({ code: 'custom', path: ['customerId'], message: 'Choose an existing customer or enter a new customer.' })
    }
  })

export const reservationPatchSchema = z.object({
  kind: z.enum(['reservation', 'inquiry', 'waitlist']).optional(),
  requestedUnitTypeId: optionalText(80),
  requestedSize: optionalText(160),
  preferredMoveInDate: z.union([z.literal(''), dateString]).optional().transform((v) => (v === '' ? null : v)),
  message: optionalText(2000),
  adminNotes: optionalText(2000),
})

export const reservationApproveSchema = z.object({
  unitId: z.string().uuid().nullable().optional(),
  holdDays: z.number().int().min(1).max(30).optional(),
})
export const reservationAssignSchema = z.object({
  unitId: z.string().uuid(),
  holdDays: z.number().int().min(1).max(30).optional(),
})
export const reservationCancelSchema = z.object({ reason: optionalText(500) })
export const reservationConvertSchema = z.object({
  moveInDate: dateString.optional(),
  monthlyPriceCents: z.number().int().min(0).max(100_000_000).optional().nullable(),
  notes: optionalText(1000),
})

export const rentalEndSchema = z.object({
  moveOutDate: dateString.optional(),
  unitStatus: z.enum(['available', 'maintenance']).default('available'),
  notes: optionalText(1000),
})
export const paymentSchema = z.object({
  amountCents: z.number().int().positive().max(100_000_000),
  paidOn: dateString,
  method: z.enum(['cash', 'check', 'card', 'ach', 'other']).default('cash'),
  reference: optionalText(120),
})

export const settingsPatchSchema = z.object({
  businessName: trimmed(120).min(1).optional(),
  street: trimmed(160).min(1).optional(),
  cityLine: trimmed(160).min(1).optional(),
  phone: trimmed(40).min(7).optional(),
  email: z.string().trim().toLowerCase().email().max(254).optional(),
  hours: trimmed(240).min(1).optional(),
  announcement: optionalText(500),
  announcementActive: z.boolean().optional(),
  announcementStartsAt: z.string().datetime({ offset: true }).optional().nullable(),
  announcementEndsAt: z.string().datetime({ offset: true }).optional().nullable(),
  holdDays: z.number().int().min(1).max(30).optional(),
  lowAvailabilityThreshold: z.number().int().min(0).max(100).optional(),
  waitlistEnabled: z.boolean().optional(),
  publicPricingEnabled: z.boolean().optional(),
  notifyNewReservations: z.boolean().optional(),
  notifyWaitlist: z.boolean().optional(),
  notifyLowAvailability: z.boolean().optional(),
  notifyMoveInReminders: z.boolean().optional(),
})

export const unitTypePricingSchema = z.object({
  prices: z.array(
    z.object({
      unitTypeId: z.string().trim().min(1).max(80),
      defaultMonthlyPriceCents: z.number().int().min(0).max(100_000_000).nullable(),
    }),
  ).min(1).max(50),
})

export const notificationsReadSchema = z.object({
  ids: z.array(z.string().uuid()).max(100).optional(),
  all: z.boolean().optional(),
})
