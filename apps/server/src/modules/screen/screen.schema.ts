import { isScreenTimeZone } from '@december/shared'
import { z } from 'zod'

export const screenParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const startScreenBodySchema = z
    .object({
        // the user's IANA time zone, for the tray clock (RC10-A)
        tz: z
            .string()
            .refine((value) => isScreenTimeZone(value), 'Invalid time zone')
            .optional(),
    })
    .default({})

export const screenControlBodySchema = z.object({
    mode: z.enum(['user', 'agent']),
})
