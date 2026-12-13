import { z } from 'zod'

export const browserProfileParamsSchema = z.object({
    id: z.string().uuid('session id is not valid'),
})
