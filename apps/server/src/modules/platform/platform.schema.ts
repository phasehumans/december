import { z } from 'zod'

// no page means every page up to the cap (1,000 repositories a host)
export const listReposQuerySchema = z.object({
    page: z.coerce.number().int().min(1).max(1000).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    search: z.string().trim().min(1).max(200).optional(),
})
