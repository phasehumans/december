export type AdminContext = {
    adminUserId: string
}

export type AnnouncementFields = {
    title: string
    body: string
    actionLabel: string
    actionUrl: string
    priority: number
    startsAt: string | null
    endsAt: string | null
}

export type CreateAnnouncement = AdminContext & {
    fields: AnnouncementFields
}

export type UpdateAnnouncement = AdminContext & {
    announcementId: string
    fields: AnnouncementFields
}

export type AnnouncementTarget = AdminContext & {
    announcementId: string
}

export type UploadAnnouncementPicture = AdminContext & {
    announcementId: string
    bytes: Uint8Array
}

export type AdminAnnouncementStatus = 'draft' | 'scheduled' | 'live' | 'ended'

/** one row of the Announcements tab */
export type AdminAnnouncement = {
    id: string
    title: string
    body: string
    actionLabel: string
    actionUrl: string
    priority: number
    startsAt: string | null
    endsAt: string | null
    publishedAt: string | null
    status: AdminAnnouncementStatus
    pictureVersion: string | null
    createdAt: string
    counts: { shown: number; closed: number; clicked: number }
}
