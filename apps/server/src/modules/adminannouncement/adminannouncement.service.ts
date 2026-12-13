import { AppError } from '../../shared/appError'
import { deleteObject, putBinaryFile } from '../../shared/project-storage'
import { adminRepository } from '../admin/admin.repository'
import { announcementRepository } from '../announcement/announcement.repository'
import { announcementPictureKey, sniffPictureType } from '../announcement/announcement.utils'

import type {
    AdminAnnouncement,
    AdminAnnouncementStatus,
    AnnouncementFields,
    AnnouncementTarget,
    CreateAnnouncement,
    UpdateAnnouncement,
    UploadAnnouncementPicture,
} from './adminannouncement.types'

type Row = NonNullable<Awaited<ReturnType<typeof announcementRepository.findById>>>

const statusOf = (row: Row, now: Date): AdminAnnouncementStatus => {
    if (!row.publishedAt) return 'draft'
    if (row.endsAt && row.endsAt <= now) return 'ended'
    if (row.startsAt && row.startsAt > now) return 'scheduled'
    return 'live'
}

const toAdminAnnouncement = (
    row: Row,
    counts: AdminAnnouncement['counts'],
    now: Date
): AdminAnnouncement => ({
    id: row.id,
    title: row.title,
    body: row.body,
    actionLabel: row.actionLabel,
    actionUrl: row.actionUrl,
    priority: row.priority,
    startsAt: row.startsAt?.toISOString() ?? null,
    endsAt: row.endsAt?.toISOString() ?? null,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    status: statusOf(row, now),
    pictureVersion: row.pictureKey ? String(row.updatedAt.getTime()) : null,
    createdAt: row.createdAt.toISOString(),
    counts,
})

const toDates = (fields: AnnouncementFields) => ({
    title: fields.title,
    body: fields.body,
    actionLabel: fields.actionLabel,
    actionUrl: fields.actionUrl,
    priority: fields.priority,
    startsAt: fields.startsAt ? new Date(fields.startsAt) : null,
    endsAt: fields.endsAt ? new Date(fields.endsAt) : null,
})

const audit = async (data: {
    adminUserId: string
    action: string
    targetId: string
    title: string
}) => {
    const { adminUserId, action, targetId, title } = data
    await adminRepository.writeAuditLog({
        adminUserId,
        action,
        targetType: 'announcement',
        targetId,
        metadata: { title },
    })
}

const findOr404 = async (announcementId: string) => {
    const row = await announcementRepository.findById(announcementId)
    if (!row) {
        throw new AppError('announcement not found', 404)
    }
    return row
}

type RowWithCount = Row & { _count: { views: number } }

/** rows with how many people saw, closed and clicked each one */
const withCounts = async (rows: RowWithCount[]): Promise<AdminAnnouncement[]> => {
    const ids = rows.map((row) => row.id)
    const { closed, clicked } =
        ids.length > 0
            ? await announcementRepository.countClosedAndClicked(ids)
            : { closed: [], clicked: [] }
    const countIn = (groups: typeof closed, id: string) =>
        groups.find((group) => group.announcementId === id)?._count._all ?? 0
    const now = new Date()
    return rows.map((row) =>
        toAdminAnnouncement(
            row,
            {
                shown: row._count.views,
                closed: countIn(closed, row.id),
                clicked: countIn(clicked, row.id),
            },
            now
        )
    )
}

const one = async (row: Row): Promise<AdminAnnouncement> => {
    const withCount = await announcementRepository.findByIdWithCount(row.id)
    if (!withCount) {
        throw new AppError('announcement not found', 404)
    }
    const [announcement] = await withCounts([withCount])
    return announcement!
}

/** every announcement, newest first, with how many people saw, closed and clicked it */
const list = async (data: {
    adminUserId: string
}): Promise<{ announcements: AdminAnnouncement[] }> => {
    const { adminUserId } = data
    const rows = await announcementRepository.listAll()
    return { announcements: await withCounts(rows) }
}

/** a new draft: nobody sees it until it is published */
const create = async (data: CreateAnnouncement): Promise<{ announcement: AdminAnnouncement }> => {
    const { adminUserId, fields } = data
    const row = await announcementRepository.create({
        ...toDates(fields),
        createdById: adminUserId,
    })
    await audit({ adminUserId, action: 'announcement.create', targetId: row.id, title: row.title })
    return { announcement: await one(row) }
}

const update = async (data: UpdateAnnouncement): Promise<{ announcement: AdminAnnouncement }> => {
    const { adminUserId, announcementId, fields } = data
    await findOr404(announcementId)
    const row = await announcementRepository.update(announcementId, toDates(fields))
    await audit({ adminUserId, action: 'announcement.update', targetId: row.id, title: row.title })
    return { announcement: await one(row) }
}

/** png, jpeg or webp, checked from the bytes. It replaces the old picture */
const uploadPicture = async (
    data: UploadAnnouncementPicture
): Promise<{ announcement: AdminAnnouncement }> => {
    const { adminUserId, announcementId, bytes } = data
    await findOr404(announcementId)
    const pictureType = sniffPictureType(bytes)
    if (!pictureType) {
        throw new AppError('the picture must be a png, jpeg or webp file', 400)
    }
    const pictureKey = announcementPictureKey(announcementId)
    await putBinaryFile({ key: pictureKey, content: bytes, contentType: pictureType })
    const row = await announcementRepository.update(announcementId, { pictureKey, pictureType })
    await audit({ adminUserId, action: 'announcement.picture', targetId: row.id, title: row.title })
    return { announcement: await one(row) }
}

const removePicture = async (
    data: AnnouncementTarget
): Promise<{ announcement: AdminAnnouncement }> => {
    const { adminUserId, announcementId } = data
    const existing = await findOr404(announcementId)
    if (existing.pictureKey) {
        await deleteObject(existing.pictureKey)
    }
    const row = await announcementRepository.update(announcementId, {
        pictureKey: null,
        pictureType: null,
    })
    await audit({
        adminUserId,
        action: 'announcement.picture.remove',
        targetId: row.id,
        title: row.title,
    })
    return { announcement: await one(row) }
}

const publish = async (data: AnnouncementTarget): Promise<{ announcement: AdminAnnouncement }> => {
    const { adminUserId, announcementId } = data
    const existing = await findOr404(announcementId)
    const row = existing.publishedAt
        ? existing
        : await announcementRepository.update(announcementId, { publishedAt: new Date() })
    await audit({ adminUserId, action: 'announcement.publish', targetId: row.id, title: row.title })
    return { announcement: await one(row) }
}

const unpublish = async (
    data: AnnouncementTarget
): Promise<{ announcement: AdminAnnouncement }> => {
    const { adminUserId, announcementId } = data
    await findOr404(announcementId)
    const row = await announcementRepository.update(announcementId, { publishedAt: null })
    await audit({
        adminUserId,
        action: 'announcement.unpublish',
        targetId: row.id,
        title: row.title,
    })
    return { announcement: await one(row) }
}

/** the announcement, who saw it, and its picture */
const remove = async (data: AnnouncementTarget): Promise<{ deleted: true }> => {
    const { adminUserId, announcementId } = data
    const existing = await findOr404(announcementId)
    await announcementRepository.remove(announcementId)
    if (existing.pictureKey) {
        await deleteObject(existing.pictureKey).catch((error: unknown) => {
            // the row is gone already; a left-over picture is only storage
            console.warn('[announcement] could not delete the picture', error)
        })
    }
    await audit({
        adminUserId,
        action: 'announcement.delete',
        targetId: existing.id,
        title: existing.title,
    })
    return { deleted: true }
}

export const adminannouncementService = {
    list,
    create,
    update,
    uploadPicture,
    removePicture,
    publish,
    unpublish,
    remove,
}
