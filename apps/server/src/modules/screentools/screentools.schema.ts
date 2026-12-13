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
 * SZ1-C: any size, from the Computer tab's shape (`tab`) or picked (`user`). `fit: true`
 * with `tab` is Fit the tab: it ends a picked size (Q1). The older `{ size }` of the ⋯ menu
 * is a picked size.
 */
export const screenSizeBodySchema = z
    .union([
        z.object({
            width: z.number().int(),
            height: z.number().int(),
            source: z.enum(['tab', 'user']),
            fit: z.boolean().optional(),
        }),
        z.object({ size: z.enum(['1024x768', '1280x800']) }),
    ])
    .transform((body) => {
        if ('size' in body) {
            const [width, height] = body.size.split('x').map(Number) as [number, number]
            return { width, height, source: 'user' as const, fit: false }
        }
        return { ...body, fit: body.source === 'tab' && body.fit === true }
    })
    .refine((body) => isAllowedScreenSize(body.width, body.height), { message: SIZE_RULE })
