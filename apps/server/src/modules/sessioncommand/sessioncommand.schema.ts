import { z } from 'zod'

import { GLOB_CHARS, GLOB_LIMIT } from './sessioncommand.utils'

export const sessionIdParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})

export const compactBodySchema = z.object({
    focus: z.string().trim().max(500).optional(),
})

export const rewindBodySchema = z.object({
    sequence: z.number().int().min(1),
})

export const sideQuestionBodySchema = z.object({
    question: z.string().trim().min(1, 'question is required').max(2000),
})

export const codeSearchQuerySchema = z.object({
    q: z.string().trim().min(1, 'q is required').max(200),
})

export const checkQuerySchema = z.object({
    sessionId: z.string().uuid('Invalid session ID').optional(),
})

export const reviewBodySchema = z.object({
    url: z.string().trim().url('url must be a pull request link').max(500),
})

export const taskParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
    pid: z.coerce.number().int().min(2, 'Invalid process id').max(4_194_304, 'Invalid process id'),
})

export const taskLogQuerySchema = z.object({
    offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
})

/**
 * a "files to include" or "files to exclude" box of the Search view (FL5): comma
 * separated globs, each 1-100 characters, at most 10, one line. A list is taken too
 */
const globListSchema = z.preprocess(
    (value) => (Array.isArray(value) ? value.join(',') : value),
    z
        .string()
        .max(2000, 'globs are too long')
        .regex(/^[^\0\r\n]*$/, 'globs must be one line')
        .transform((text) =>
            text
                .split(',')
                .map((glob) => glob.trim())
                .filter((glob) => glob.length > 0)
        )
        .pipe(
            z
                .array(z.string().max(GLOB_CHARS, `a glob is at most ${GLOB_CHARS} characters`))
                .max(GLOB_LIMIT, `at most ${GLOB_LIMIT} globs`)
        )
)

// the Editor's Search view: fixed text or a regex in the files of the session machine
export const fileSearchQuerySchema = z.object({
    q: z
        .string()
        .min(1, 'q is required')
        .max(200, 'q is too long')
        .regex(/^[^\0\r\n]*$/, 'q must be one line'),
    case: z.enum(['0', '1']).optional(),
    regex: z.enum(['0', '1']).optional(),
    word: z.enum(['0', '1']).optional(),
    include: globListSchema.optional(),
    exclude: globListSchema.optional(),
})

// Replace all of the Search view (FL5)
export const fileReplaceBodySchema = z.object({
    query: z
        .string({ error: 'query is required' })
        .min(1, 'query is required')
        .max(200, 'query is too long')
        .regex(/^[^\0\r\n]*$/, 'query must be one line'),
    replacement: z
        .string({ error: 'replacement is required' })
        .max(1000, 'replacement is too long')
        .regex(/^[^\0]*$/, 'replacement is not valid'),
    matchCase: z.boolean().optional().default(false),
    regex: z.boolean().optional().default(false),
    word: z.boolean().optional().default(false),
    include: globListSchema.optional(),
    exclude: globListSchema.optional(),
})

// the Problems panel's check (LS2): no options
export const runCheckBodySchema = z.object({})
