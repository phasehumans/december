import express, { Router } from 'express'

import { AppError } from '../../shared/appError'
import { ANNOUNCEMENT_PICTURE_MAX_BYTES } from '../announcement/announcement.utils'

import { adminannouncementController } from './adminannouncement.controller'

import type { NextFunction, Request, Response } from 'express'

const readPicture = express.raw({
    type: 'application/octet-stream',
    limit: ANNOUNCEMENT_PICTURE_MAX_BYTES,
})

/** reads the picture from the body. A body over 2 MB stops here with a 413 */
const readPictureBody = (req: Request, res: Response, next: NextFunction) =>
    readPicture(req, res, (error?: unknown) => {
        if ((error as { type?: string } | undefined)?.type === 'entity.too.large') {
            return next(new AppError('the picture is larger than 2 MB', 413))
        }
        return next(error)
    })

// mounted inside the admin router, after requireAdmin and requireAdminCode. Every write is in
// the admin audit log
const adminannouncementRouter = Router()

adminannouncementRouter.get('/announcements', adminannouncementController.list)
adminannouncementRouter.post('/announcements', adminannouncementController.create)
adminannouncementRouter.post('/announcements/:id', adminannouncementController.update)
adminannouncementRouter.get('/announcements/:id/picture', adminannouncementController.getPicture)
adminannouncementRouter.post(
    '/announcements/:id/picture',
    readPictureBody,
    adminannouncementController.uploadPicture
)
adminannouncementRouter.post(
    '/announcements/:id/picture/remove',
    adminannouncementController.removePicture
)
adminannouncementRouter.post('/announcements/:id/publish', adminannouncementController.publish)
adminannouncementRouter.post('/announcements/:id/unpublish', adminannouncementController.unpublish)
adminannouncementRouter.post('/announcements/:id/delete', adminannouncementController.remove)

export default adminannouncementRouter
