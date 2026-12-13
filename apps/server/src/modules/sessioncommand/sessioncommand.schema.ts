import { z } from 'zod'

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

// the Editor's Search view: fixed text in the files of the session machine
export const fileSearchQuerySchema = z.object({
    q: z
        .string()
        .min(1, 'q is required')
        .max(200, 'q is too long')
        .regex(/^[^\r\n]*$/, 'q must be one line'),
    case: z.enum(['0', '1']).optional(),
})
