import { USER_MEMORY_MAX_BYTES, utf8Bytes } from '@december/shared/agent-context'
import { z } from 'zod'

// the longest memory of all; a memory December saved has a shorter limit, which the service
// checks by its source (M7)
const content = z
    .string()
    .trim()
    .min(1, 'write the memory')
    .refine(
        (value) => utf8Bytes(value) <= USER_MEMORY_MAX_BYTES,
        `a memory is at most ${USER_MEMORY_MAX_BYTES / 1024} KiB`
    )

export const memoryIdParamsSchema = z.object({ id: z.string().uuid('memory not found') }).strict()

export const memorySettingsSchema = z.object({ enabled: z.boolean() }).strict()

export const memoryContentSchema = z.object({ content }).strict()

/** an edit: the text, the switch, or both */
export const memoryUpdateSchema = z
    .object({ content: content.optional(), enabled: z.boolean().optional() })
    .strict()
    .refine((value) => value.content !== undefined || value.enabled !== undefined, {
        message: 'nothing to change',
    })
