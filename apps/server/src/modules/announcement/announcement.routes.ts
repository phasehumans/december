import { Router } from 'express'

import { authMiddleware } from '../../middleware/auth.middleware'

import { announcementController } from './announcement.controller'

const announcementRouter = Router()

announcementRouter.use(authMiddleware)

announcementRouter.get('/next', announcementController.getNext)
announcementRouter.get('/:id/picture', announcementController.getPicture)
announcementRouter.post('/:id/seen', announcementController.markSeen)
announcementRouter.post('/:id/close', announcementController.close)
announcementRouter.post('/:id/click', announcementController.click)

export default announcementRouter
