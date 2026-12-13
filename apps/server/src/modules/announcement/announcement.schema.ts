import { z } from 'zod'

export const AnnouncementParamsSchema = z.object({
    id: z.string().uuid('announcement id must be a uuid'),
})
