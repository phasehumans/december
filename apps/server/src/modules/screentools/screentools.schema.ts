import { SANDBOX_OWN_PORTS, SCREEN_SIZE_LIMITS, isAllowedScreenSize } from '@december/shared'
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

/** the words of a refused size, from the shared limits (ZM1-C: 800 x 500 at the least) */
const SIZE_RULE =
    `Width ${SCREEN_SIZE_LIMITS.minWidth}-${SCREEN_SIZE_LIMITS.maxWidth} and ` +
    `height ${SCREEN_SIZE_LIMITS.minHeight}-${SCREEN_SIZE_LIMITS.maxHeight}, ` +
    `multiples of ${SCREEN_SIZE_LIMITS.step}`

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
