export type AnnouncementKind = 'standard' | 'super-crew'

/** what Home gets: one card, or none */
export type AnnouncementCard = {
    id: string
    kind: AnnouncementKind
    title: string
    body: string
    actionLabel: string
    actionUrl: string
    // changes when the picture changes, so the browser fetches the new one; null with no picture
    pictureVersion: string | null
}

export type GetNextAnnouncement = {
    userId: string
}

export type RecordAnnouncementEvent = {
    userId: string
    announcementId: string
    event: 'seen' | 'close' | 'click'
}

export type GetAnnouncementPicture = {
    announcementId: string
    // the admin page previews drafts too
    includeDrafts: boolean
}

export type AnnouncementPicture = {
    body: Uint8Array
    contentType: string
}
