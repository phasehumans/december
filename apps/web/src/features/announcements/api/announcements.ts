import { apiFetch, apiRequest } from '@/shared/api/client'

export type AnnouncementKind = 'standard' | 'super-crew'

/** the one card Home may show now. Super Crew is built in and opens its own card */
export interface AnnouncementCardData {
    id: string
    kind: AnnouncementKind
    title: string
    body: string
    actionLabel: string
    actionUrl: string
    // changes with the picture; null when there is none
    pictureVersion: string | null
}

const getNext = () =>
    apiRequest<{ announcement: AnnouncementCardData | null }>('/announcements/next')

const markSeen = (id: string) =>
    apiRequest<{ ok: true }>(`/announcements/${id}/seen`, { method: 'POST' })

const close = (id: string) =>
    apiRequest<{ ok: true }>(`/announcements/${id}/close`, { method: 'POST' })

const click = (id: string) =>
    apiRequest<{ ok: true }>(`/announcements/${id}/click`, { method: 'POST' })

/** a picture behind the sign-in, as a blob URL for <img>. The caller revokes it */
const fetchPicture = async (path: string) => {
    const res = await apiFetch(path)
    if (!res.ok) {
        throw new Error(`picture failed with ${res.status}`)
    }
    return URL.createObjectURL(await res.blob())
}

export const announcementsAPI = { getNext, markSeen, close, click, fetchPicture }
