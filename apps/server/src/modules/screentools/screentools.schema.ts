import { SANDBOX_OWN_PORTS, isAllowedScreenSize } from '@december/shared'
import { z } from 'zod'

export const screenToolsParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const artifactOpenParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
    artifactId: z.string().uuid('Invalid artifact ID'),
})

export const restartBodySchema = z.object({
    target: z.enum(['chromium', 'screen']),
})

/** CT6-C: ⋯ > Open :port in the desktop (an app port of the session, never the sandbox's own) */
export const openPortBodySchema = z.object({
    port: z
        .number()
        .int()
        .min(1)
        .max(65535)
        .refine((port) => !SANDBOX_OWN_PORTS.includes(port), { message: 'Not an app port' }),
})

const SIZE_RULE = 'Width 1024-1600 and height 640-1200, multiples of 8'

/**
 * SZ1-C: any size within the limits, from the Computer tab's shape. A size the user picks
 * (`source: 'user'`, Fit the tab, the older `{ size }`) is gone with take over (TK1-B).
 */
export const screenSizeBodySchema = z
    .object({
        width: z.number().int(),
        height: z.number().int(),
        source: z.literal('tab'),
    })
    .refine((body) => isAllowedScreenSize(body.width, body.height), { message: SIZE_RULE })
