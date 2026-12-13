import { apiRequest } from '@/shared/api/client'

export type WaitlistFeature = 'super-crew'

/** the goals on the intro's goal screen; the server keeps the same list (waitlist.schema.ts) */
export type WaitlistGoal = 'ci' | 'bugs' | 'reviews' | 'deps' | 'scratch'

export interface WaitlistState {
    feature: WaitlistFeature
    joined: boolean
    joinedAt: string | null
    popupSeen: boolean
    canShowPopup: boolean
    /** the Super Crew page's intro was seen once, so the page opens on its last card */
    introSeen: boolean
    goal: WaitlistGoal | null
}

const getState = (feature: WaitlistFeature) => apiRequest<WaitlistState>(`/waitlist/${feature}`)

const join = (feature: WaitlistFeature, goal?: WaitlistGoal) =>
    apiRequest<WaitlistState>(`/waitlist/${feature}/join`, {
        method: 'POST',
        body: JSON.stringify(goal ? { goal } : {}),
    })

const markSeen = (feature: WaitlistFeature) =>
    apiRequest<WaitlistState>(`/waitlist/${feature}/seen`, { method: 'POST' })

const markIntroSeen = (feature: WaitlistFeature) =>
    apiRequest<WaitlistState>(`/waitlist/${feature}/intro-seen`, { method: 'POST' })

export const waitlistAPI = { getState, join, markSeen, markIntroSeen }
