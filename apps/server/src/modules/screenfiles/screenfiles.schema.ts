import { z } from 'zod'

import { isSafeDownloadName } from './screenfiles.utils'

export const screenSessionParamsSchema = z.object({
    id: z.string().uuid('session id is not valid'),
})

export const downloadParamsSchema = z.object({
    id: z.string().uuid('session id is not valid'),
    name: z
        .string()
        .min(1, 'name is required')
        .max(255)
        .refine(isSafeDownloadName, 'this file name is not allowed'),
})
