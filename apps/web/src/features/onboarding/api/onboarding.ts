import { apiRequest } from '@/shared/api/client'

export type OnboardingStep = 'github' | 'start'

export const ONBOARDING_STEPS: OnboardingStep[] = ['github', 'start']

/** each step is done from real data on the server, never because the user skipped it */
export type OnboardingState = {
    completedAt: string | null
    /** `models` is a step of older versions that a user may still have saved */
    step: OnboardingStep | 'models' | null
    steps: {
        /** a connected git host: GitHub or GitLab */
        github: boolean
    }
    github: { accountLogin: string | null } | null
    /** the December GitHub App is installed, so `@trydecember` comments start runs */
    githubApp?: boolean
    gitlab?: { username: string } | null
}

const get = () => apiRequest<OnboardingState>('/setting/onboarding')

const update = (data: { step: OnboardingStep }) =>
    apiRequest<OnboardingState>('/setting/onboarding', {
        method: 'PATCH',
        body: JSON.stringify(data),
    })

const complete = () =>
    apiRequest<OnboardingState>('/setting/onboarding/complete', {
        method: 'POST',
    })

export const onboardingAPI = {
    get,
    update,
    complete,
}
