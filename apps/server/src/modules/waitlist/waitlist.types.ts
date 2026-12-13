import type { WaitlistFeature, WaitlistGoal } from './waitlist.schema'

export type GetWaitlistState = {
    userId: string
    feature: WaitlistFeature
}

export type JoinWaitlist = {
    userId: string
    feature: WaitlistFeature
    goal?: WaitlistGoal
}

export type MarkPopupSeen = {
    userId: string
    feature: WaitlistFeature
}

export type MarkIntroSeen = {
    userId: string
    feature: WaitlistFeature
}

export type WaitlistState = {
    feature: WaitlistFeature
    joined: boolean
    joinedAt: string | null
    popupSeen: boolean
    canShowPopup: boolean
    /** the intro on the Super Crew page was seen once, so the page opens on its last card */
    introSeen: boolean
    goal: WaitlistGoal | null
}
