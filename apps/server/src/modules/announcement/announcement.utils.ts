import type { AnnouncementCard } from './announcement.types'

/** Super Crew is announcement 1, built in: it goes after admin announcements with priority 0 or more */
export const SUPER_CREW_PRIORITY = 0
export const SUPER_CREW_ANNOUNCEMENT_ID = 'super-crew'

/** pictures: png, jpeg or webp, up to 2 MB (680 x 372 is twice the card size) */
export const ANNOUNCEMENT_PICTURE_MAX_BYTES = 2 * 1024 * 1024

export const announcementPictureKey = (announcementId: string) =>
    `announcements/${announcementId}/picture`

/** the image type from the first bytes, never from what the browser says. null for anything else */
export const sniffPictureType = (bytes: Uint8Array): string | null => {
    const starts = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b)
    if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
    if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg'
    if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp'
    return null
}

/**
 * A link value that opens no page: the card shows the command that installs the CLI and the
 * button copies it. The same word as in apps/web/src/features/announcements/lib/rules.ts.
 */
export const CLI_INSTALL_ACTION = 'cli-install'

/**
 * The button's link: a path in the app ("/settings/models", not "//host"), an https link, or
 * "cli-install". Anything else (javascript:, http:, data:) is refused.
 */
export const isSafeActionUrl = (url: string) => {
    if (url === CLI_INSTALL_ACTION) return true
    // no spaces or control characters anywhere in the link
    if ([...url].some((ch) => ch.charCodeAt(0) <= 0x20 || ch.charCodeAt(0) === 0x7f)) return false
    if (url.startsWith('/')) return !url.startsWith('//') && !url.startsWith('/\\')
    try {
        return new URL(url).protocol === 'https:'
    } catch {
        return false
    }
}

type AnnouncementRow = {
    id: string
    title: string
    body: string
    actionLabel: string
    actionUrl: string
    pictureKey: string | null
    updatedAt: Date
}

export const toAnnouncementCard = (row: AnnouncementRow): AnnouncementCard => ({
    id: row.id,
    kind: 'standard',
    title: row.title,
    body: row.body,
    actionLabel: row.actionLabel,
    actionUrl: row.actionUrl,
    pictureVersion: row.pictureKey ? String(row.updatedAt.getTime()) : null,
})

export const superCrewCard = (): AnnouncementCard => ({
    id: SUPER_CREW_ANNOUNCEMENT_ID,
    kind: 'super-crew',
    title: 'Super Crew',
    body: '',
    actionLabel: '',
    actionUrl: '',
    pictureVersion: null,
})
