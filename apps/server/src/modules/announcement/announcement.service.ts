import { AppError } from '../../shared/appError'
import { getBinaryFile } from '../../shared/project-storage'
import { waitlistService } from '../waitlist/waitlist.service'

import { announcementRepository } from './announcement.repository'
import { SUPER_CREW_PRIORITY, superCrewCard, toAnnouncementCard } from './announcement.utils'

import type {
    AnnouncementCard,
    AnnouncementPicture,
    GetAnnouncementPicture,
    GetNextAnnouncement,
    RecordAnnouncementEvent,
} from './announcement.types'

/**
 * The one card Home may show now (Q1-A: one at a time). Nobody gets one before onboarding is
 * done. Super Crew is built in: it shows once per account, after admin announcements with
 * priority 0 or more.
 */
const getNext = async (
    data: GetNextAnnouncement
): Promise<{ announcement: AnnouncementCard | null }> => {
    const { userId } = data
    const user = await announcementRepository.findUserOnboarding(userId)
    if (!user) {
        throw new AppError('user not found', 404)
    }
    if (!user.onboardingCompletedAt) {
        return { announcement: null }
    }

    const [row, superCrew] = await Promise.all([
        announcementRepository.findNextForUser({ userId, now: new Date() }),
        waitlistService.getState({ userId, feature: 'super-crew' }),
    ])

    if (row && row.priority >= SUPER_CREW_PRIORITY) {
        return { announcement: toAnnouncementCard(row) }
    }
    if (superCrew.canShowPopup) {
        return { announcement: superCrewCard() }
    }
    return { announcement: row ? toAnnouncementCard(row) : null }
}

/** seen when the card opens; gone for good after "Not now" (close) or the button (click) */
const recordEvent = async (data: RecordAnnouncementEvent): Promise<{ ok: true }> => {
    const { userId, announcementId, event } = data
    const announcement = await announcementRepository.findPublishedById(announcementId)
    if (!announcement) {
        throw new AppError('announcement not found', 404)
    }

    await announcementRepository.ensureView({ userId, announcementId })
    const at = new Date()
    if (event === 'close') {
        await announcementRepository.setClosedAtIfEmpty({ userId, announcementId, at })
    }
    if (event === 'click') {
        await announcementRepository.setClickedAtIfEmpty({ userId, announcementId, at })
    }
    return { ok: true }
}

/** the picture of a published announcement (the admin page also reads drafts) */
const getPicture = async (data: GetAnnouncementPicture): Promise<AnnouncementPicture> => {
    const { announcementId, includeDrafts } = data
    const row = await announcementRepository.findPicture(announcementId)
    if (!row || !row.pictureKey || !row.pictureType || (!includeDrafts && !row.publishedAt)) {
        throw new AppError('picture not found', 404)
    }

    const file = await getBinaryFile(row.pictureKey)
    if (!file) {
        throw new AppError('picture not found', 404)
    }
    return { body: file.body, contentType: row.pictureType }
}

export const announcementService = {
    getNext,
    recordEvent,
    getPicture,
}
