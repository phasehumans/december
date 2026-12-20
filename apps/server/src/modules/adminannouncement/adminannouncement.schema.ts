import { z } from 'zod'

import { isSafeActionUrl } from '../announcement/announcement.utils'

const optionalDate = z
    .union([z.string().datetime({ offset: true, message: 'use an ISO date and time' }), z.null()])
    .optional()
    .transform((value) => value ?? null)

export const AnnouncementFieldsSchema = z
    .object({
        title: z.string().trim().min(1, 'enter a title').max(80, 'use at most 80 characters'),
        body: z.string().trim().min(1, 'enter a line').max(200, 'use at most 200 characters'),
        actionLabel: z
            .string()
            .trim()
            .min(1, 'enter a button label')
            .max(30, 'use at most 30 characters'),
        actionUrl: z
            .string()
            .trim()
            .min(1, 'enter a link')
            .max(500, 'use at most 500 characters')
            .refine(
                isSafeActionUrl,
                'use a path in the app (/settings), an https link, or cli-install'
            ),
        priority: z.number().int().min(-1000).max(1000).default(10),
        startsAt: optionalDate,
        endsAt: optionalDate,
    })
    .strict()
    .refine(
        (value) =>
            !value.startsAt || !value.endsAt || new Date(value.endsAt) > new Date(value.startsAt),
        { message: 'the end must be after the start', path: ['endsAt'] }
    )

export const AdminAnnouncementParamsSchema = z.object({
    id: z.string().uuid('announcement id must be a uuid'),
})
