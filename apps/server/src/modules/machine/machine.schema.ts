import { z } from 'zod'

export const machineParamsSchema = z.object({
    id: z.string().uuid('Invalid session ID'),
})
