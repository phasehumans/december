import { AppError } from '../../shared/appError'

import { waitlistRepository } from './waitlist.repository'
import { WAITLIST_GOALS, type WaitlistGoal } from './waitlist.schema'

import type {
    GetWaitlistState,
    JoinWaitlist,
    MarkIntroSeen,
    MarkPopupSeen,
    WaitlistState,
} from './waitlist.types'

// a goal saved before the list changed reads as none, so the web never gets an unknown id
const toGoal = (goal: string | null | undefined): WaitlistGoal | null =>
    (WAITLIST_GOALS as readonly string[]).includes(goal ?? '') ? (goal as WaitlistGoal) : null

const getState = async (data: GetWaitlistState): Promise<WaitlistState> => {
    const { userId, feature } = data
    const [entry, user] = await Promise.all([
        waitlistRepository.findEntry({ userId, feature }),
        waitlistRepository.findUserOnboarding(userId),
    ])

    if (!user) {
        throw new AppError('user not found', 404)
    }

    const joinedAt = entry?.joinedAt ?? null
    const popupSeen = Boolean(entry?.popupSeenAt)

    return {
        feature,
        joined: Boolean(joinedAt),
        joinedAt: joinedAt ? joinedAt.toISOString() : null,
        popupSeen,
        canShowPopup: Boolean(user.onboardingCompletedAt) && !popupSeen,
        introSeen: Boolean(entry?.introSeenAt),
        goal: toGoal(entry?.goal),
    }
}

// joining twice keeps the first time; a goal picked later replaces the earlier one
const join = async (data: JoinWaitlist): Promise<WaitlistState> => {
    const { userId, feature, goal } = data
    await waitlistRepository.ensureEntry({ userId, feature })
    await waitlistRepository.setJoinedAtIfEmpty({ userId, feature, at: new Date() })
    if (goal) {
        await waitlistRepository.setGoal({ userId, feature, goal })
    }
    return getState({ userId, feature })
}

const markPopupSeen = async (data: MarkPopupSeen): Promise<WaitlistState> => {
    const { userId, feature } = data
    await waitlistRepository.ensureEntry({ userId, feature })
    await waitlistRepository.setPopupSeenAtIfEmpty({ userId, feature, at: new Date() })
    return getState({ userId, feature })
}

const markIntroSeen = async (data: MarkIntroSeen): Promise<WaitlistState> => {
    const { userId, feature } = data
    await waitlistRepository.ensureEntry({ userId, feature })
    await waitlistRepository.setIntroSeenAtIfEmpty({ userId, feature, at: new Date() })
    return getState({ userId, feature })
}

export const waitlistService = {
    getState,
    join,
    markPopupSeen,
    markIntroSeen,
}
