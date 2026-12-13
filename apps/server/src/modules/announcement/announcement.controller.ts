import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'

import { AnnouncementParamsSchema } from './announcement.schema'
import { announcementService } from './announcement.service'

import type { RecordAnnouncementEvent } from './announcement.types'
import type { Request, Response } from 'express'

const requireUserId = (req: Request) => {
    const userId = req.user?.userId as string | undefined
    if (!userId) {
        throw new AppError('unauthorized', 401)
    }
    return userId
}

const getNext = asyncHandler(async (req: Request, res: Response) => {
    const userId = requireUserId(req)
    const result = await announcementService.getNext({ userId })
    return sendSuccess(res, 'announcement fetched successfully', result)
})

const record = (event: RecordAnnouncementEvent['event']) =>
    asyncHandler(async (req: Request, res: Response) => {
        const userId = requireUserId(req)
        const { id } = AnnouncementParamsSchema.parse(req.params)
        const result = await announcementService.recordEvent({ userId, announcementId: id, event })
        return sendSuccess(res, 'announcement updated successfully', result)
    })

const getPicture = asyncHandler(async (req: Request, res: Response) => {
    requireUserId(req)
    const { id } = AnnouncementParamsSchema.parse(req.params)
    const picture = await announcementService.getPicture({
        announcementId: id,
        includeDrafts: false,
    })
    res.setHeader('Content-Type', picture.contentType)
    res.setHeader('Cache-Control', 'private, max-age=86400')
    return res.status(200).send(Buffer.from(picture.body))
})

export const announcementController = {
    getNext,
    markSeen: record('seen'),
    close: record('close'),
    click: record('click'),
    getPicture,
}
