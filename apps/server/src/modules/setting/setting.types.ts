import type { PullRequestSettingsValues } from '@december/shared'

export type GetMe = {
    userId: string
}

export type GetProfile = {
    userId: string
}

export type UpdateName = {
    userId: string
    name: string
}

export type ChangePassword = {
    userId: string
    // this sign-in stays; every other sign-in of the account ends
    sessionId: string
    currentPassword?: string
    newPassword: string
}

export type NotificationSettings = {
    notifyProductUpdates?: boolean
    notifySecurityAlerts?: true
    notifyLevel?: 'ALL' | 'IMPORTANT' | 'NONE'
    notifyPush?: false
    timezone?: string
}

export type UpdateNotifications = {
    userId: string
    settings: NotificationSettings
}

// "Set as default" in the prompt box: plan first
export type UpdateSessionDefaults = {
    userId: string
    defaultPlanFirst?: boolean
}

export type GetToolDenyRules = {
    userId: string
}

export type UpdateToolDenyRules = {
    userId: string
    rules: string[]
}

export type OnboardingStep = 'github' | 'start' | 'models'

export type GetOnboarding = {
    userId: string
}

export type UpdateOnboarding = {
    userId: string
    step: OnboardingStep
}

export type CompleteOnboarding = {
    userId: string
}

/** what the /onboarding page needs. Each step is done from real data. */
export type OnboardingState = {
    completedAt: Date | null
    step: OnboardingStep | null
    steps: {
        models: boolean
        // a connected git host: github (app or oauth) or gitlab
        github: boolean
    }
    github: { accountLogin: string | null } | null
    // the December GitHub App is installed, so `@trydecember` comments start runs
    githubApp: boolean
    gitlab: { username: string } | null
    wallet: { balanceInCents: number }
    ownKey: { provider: string; keyHint: string } | null
}

export type Unsubscribe = {
    userId: string
    token: string
}

export type FeedbackReason = 'wrong_result' | 'stuck' | 'error' | 'broke_code' | 'other'

/** the error card a session report was sent from */
export type FeedbackError = {
    code?: string
    provider?: string
    providerName?: string
    title: string
    text?: string
}

export type SubmitFeedback = {
    userId: string
    rating: 'sad' | 'neutral' | 'happy' | null
    feedback: string
    kind: 'feedback' | 'report'
    sessionId?: string
    reason?: FeedbackReason
    error?: FeedbackError
}

export type GetPullRequestSettings = {
    userId: string
}

export type UpdatePullRequestSettings = {
    userId: string
    settings: Partial<PullRequestSettingsValues>
}

/** web preferences kept on the account (#636). messageWhileWorking is the web steeringMode */
export type Preferences = {
    sendKey: 'enter' | 'mod-enter'
    soundOnFinish: boolean
    messageWhileWorking: 'queue' | 'send'
}

export type UpdatePreferences = {
    userId: string
    preferences: Partial<Preferences>
}

/** the sandbox settings of a user (#637) */
export type SandboxSettings = {
    idleStopMinutes: 10 | 30 | 60
    // null: never archive
    archiveAfterDays: 7 | 30 | null
}

export type GetSandboxSettings = {
    userId: string
}

export type UpdateSandboxSettings = {
    userId: string
    settings: {
        idleStopMinutes?: 10 | 30 | 60
        archiveAfterDays?: 7 | 30 | null
    }
}

export type ArchiveInactiveSessions = {
    now?: Date
}
