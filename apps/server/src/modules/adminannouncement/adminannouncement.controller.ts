import { AppError } from '../../shared/appError'
import { asyncHandler } from '../../shared/asyncHandler'
import { sendSuccess } from '../../shared/response'
import { announcementService } from '../announcement/announcement.service'

import { AdminAnnouncementParamsSchema, AnnouncementFieldsSchema } from './adminannouncement.schema'
import { adminannouncementService } from './adminannouncement.service'

import type { Request, Response } from 'express'

const adminId = (req: Request) => {
    const userId = req.user?.userId as string | undefined
    if (!userId) {
        throw new AppError('unauthorized', 401)
    }
    return userId
}

const list = asyncHandler(async (req: Request, res: Response) => {
    const result = await adminannouncementService.list({ adminUserId: adminId(req) })
    return sendSuccess(res, 'announcements fetched successfully', result)
})

const create = asyncHandler(async (req: Request, res: Response) => {
    const fields = AnnouncementFieldsSchema.parse(req.body)
    const result = await adminannouncementService.create({ adminUserId: adminId(req), fields })
    return sendSuccess(res, 'announcement created successfully', result, 201)
})

const update = asyncHandler(async (req: Request, res: Response) => {
    const { id } = AdminAnnouncementParamsSchema.parse(req.params)
    const fields = AnnouncementFieldsSchema.parse(req.body)
    const result = await adminannouncementService.update({
        adminUserId: adminId(req),
        announcementId: id,
        fields,
    })
    return sendSuccess(res, 'announcement updated successfully', result)
})

const uploadPicture = asyncHandler(async (req: Request, res: Response) => {
    const { id } = AdminAnnouncementParamsSchema.parse(req.params)
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        throw new AppError('send the picture as application/octet-stream', 400)
    }
    const result = await adminannouncementService.uploadPicture({
        adminUserId: adminId(req),
        announcementId: id,
        bytes: new Uint8Array(req.body),
    })
    return sendSuccess(res, 'picture uploaded successfully', result)
})

const target = (action: 'removePicture' | 'publish' | 'unpublish' | 'remove', message: string) =>
    asyncHandler(async (req: Request, res: Response) => {
        const { id } = AdminAnnouncementParamsSchema.parse(req.params)
        const result = await adminannouncementService[action]({
            adminUserId: adminId(req),
            announcementId: id,
        })
        return sendSuccess(res, message, result)
    })

const getPicture = asyncHandler(async (req: Request, res: Response) => {
    const { id } = AdminAnnouncementParamsSchema.parse(req.params)
    const picture = await announcementService.getPicture({
        announcementId: id,
        includeDrafts: true,
    })
    res.setHeader('Content-Type', picture.contentType)
    res.setHeader('Cache-Control', 'private, no-store')
    return res.status(200).send(Buffer.from(picture.body))
})

export const adminannouncementController = {
    list,
    create,
    update,
    uploadPicture,
    removePicture: target('removePicture', 'picture removed successfully'),
    publish: target('publish', 'announcement published successfully'),
    unpublish: target('unpublish', 'announcement unpublished successfully'),
    remove: target('remove', 'announcement deleted successfully'),
    getPicture,
}
