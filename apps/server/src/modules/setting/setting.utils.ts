import { IDLE_STOP_MINUTES, toIdleStopMinutes } from '@december/shared'

import { env } from '../../env'

import { preferencesSchema } from './setting.schema'

import type {
    FeedbackError,
    FeedbackReason,
    OnboardingStep,
    Preferences,
    SandboxSettings,
} from './setting.types'

const ONBOARDING_STEPS: OnboardingStep[] = ['github', 'start']

/** the words of each report reason, as the dialog shows them */
export const FEEDBACK_REASON_LABELS: Record<FeedbackReason, string> = {
    wrong_result: 'Wrong result',
    stuck: 'Stuck or slow',
    error: 'Error',
    broke_code: 'Broke my code',
    other: 'Other',
}

// the most of an error's text a report keeps
export const FEEDBACK_ERROR_TEXT_MAX = 2000

/** the error of a report as it is saved: set fields only, the text capped */
export const toFeedbackError = (error: FeedbackError): FeedbackError => {
    const out: FeedbackError = { title: error.title }
    if (error.code) out.code = error.code
    if (error.provider) out.provider = error.provider
    if (error.providerName) out.providerName = error.providerName
    const text = error.text?.trim()
    if (text) out.text = text.slice(0, FEEDBACK_ERROR_TEXT_MAX)
    return out
}

// the last step of older versions (how to pay for models)
const REMOVED_LAST_STEP = 'models'

/**
 * A saved step name, or null for anything that is not a step. A user who stopped on the removed
 * last step opens the last step of today.
 */
export const toOnboardingStep = (value: string | null): OnboardingStep | null =>
    value === REMOVED_LAST_STEP
        ? 'start'
        : (ONBOARDING_STEPS.find((step) => step === value) ?? null)

/**
 * The preferences saved on the account, or null when none are saved. Only valid keys are
 * kept, one by one, so a value from an older schema does not hide the others.
 */
export const toPreferences = (value: unknown): Partial<Preferences> | null => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const saved: Partial<Preferences> = {}
    for (const [key, entry] of Object.entries(value)) {
        const parsed = preferencesSchema.safeParse({ [key]: entry })
        if (parsed.success) Object.assign(saved, parsed.data)
    }
    return Object.keys(saved).length > 0 ? saved : null
}

const ARCHIVE_AFTER_DAYS = [1, 7, 15] as const
// the archive time of a user who did not choose one
export const DEFAULT_ARCHIVE_AFTER_DAYS = 7

/** the saved sandbox settings of a user; a value that is not a choice becomes the default */
export const toSandboxSettings = (data: {
    idleStopMinutes: number
    archiveAfterDays: number | null
}): SandboxSettings => ({
    // the choices are the same as in the worker's idle sweep (packages/shared, run-contract.ts)
    idleStopMinutes:
        IDLE_STOP_MINUTES.find((value) => value === data.idleStopMinutes) ??
        toIdleStopMinutes(env.SANDBOX_IDLE_STOP_MINUTES),
    archiveAfterDays:
        ARCHIVE_AFTER_DAYS.find((value) => value === data.archiveAfterDays) ??
        DEFAULT_ARCHIVE_AFTER_DAYS,
})
