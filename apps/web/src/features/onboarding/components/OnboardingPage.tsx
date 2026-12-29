import { useQuery } from '@tanstack/react-query'
import React from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { OnboardingGithubStep } from './OnboardingGithubStep'
import { OnboardingStartStep } from './OnboardingStartStep'
import { OnboardingTopBar } from './OnboardingTopBar'

import { authPrimaryButtonClass } from '@/features/auth/components/authModalStyles'
import { githubOAuth } from '@/features/auth/githubOAuth'
import { requestHomePrefill } from '@/features/home/prefill'
import {
    ONBOARDING_STEPS,
    type OnboardingState,
    type OnboardingStep,
} from '@/features/onboarding/api/onboarding'
import {
    useOnboardingMutations,
    useOnboardingState,
} from '@/features/onboarding/hooks/useOnboarding'
import { profileAPI } from '@/features/profile/api/profile'
import { useConnectedRepos } from '@/features/profile/hooks/useConnectedRepos'
import {
    isGithubConnectRequested,
    readGithubConnectError,
} from '@/features/profile/hooks/useGithubConnection'
import { LogoLoader } from '@/shared/components/ui/LogoLoader'

const STEP_TITLES: Record<OnboardingStep, string> = {
    github: 'Connect your Git provider',
    start: 'Where do you want to start?',
}

/** how long the connected account shows after GitHub, before step 2 opens by itself */
export const CONNECTED_MS = 1200

/**
 * The step to open. The old last step (`models`, how to pay) is gone: a user who stopped there
 * opens the last step of today.
 */
const resumeStep = (state: OnboardingState): OnboardingStep =>
    !state.step || state.step === 'github' ? 'github' : 'start'

/** full-screen setup flow every user sees once after sign-in. Styled like the sign-up page. */
export const OnboardingPage: React.FC = () => {
    const navigate = useNavigate()
    const location = useLocation()
    const { data: state, isLoading, error, refetch } = useOnboardingState()
    const { data: profile } = useQuery({
        queryKey: ['profile'],
        queryFn: profileAPI.getProfile,
        staleTime: 60000,
    })
    const { updateOnboarding, completeOnboarding } = useOnboardingMutations()
    const [step, setStep] = React.useState<OnboardingStep | null>(null)
    const [isConnectingGithub, setIsConnectingGithub] = React.useState(false)
    const [finishError, setFinishError] = React.useState<string | null>(null)
    // why GitHub did not connect: read once from the address, then the address is cleaned
    const [githubProblem] = React.useState(() => readGithubConnectError(location.search))
    const [isGithubRequested] = React.useState(() => isGithubConnectRequested(location.search))
    // the user just came back from GitHub, connected
    const [isJustConnected, setIsJustConnected] = React.useState(false)

    const redirectTarget = React.useMemo(() => {
        const target = new URLSearchParams(location.search).get('redirect')
        return githubOAuth.isSafeReturnPath(target) && !target.startsWith('/onboarding')
            ? target
            : '/'
    }, [location.search])

    // resume at the saved step, also after a reload or a return from GitHub. Connect GitHub saves
    // `github` before it leaves, so a connected user with that step just came back
    React.useEffect(() => {
        if (state && step === null) {
            setStep(resumeStep(state))
            setIsJustConnected(state.step === 'github' && state.steps.github && !githubProblem)
        }
    }, [state, step, githubProblem])

    React.useEffect(() => {
        const params = new URLSearchParams(location.search)
        if (!params.has('github')) return
        params.delete('github')
        params.delete('github_account')
        navigate({ pathname: location.pathname, search: params.toString() }, { replace: true })
    }, [location.pathname, location.search, navigate])

    // the account shows for a moment, then step 2 opens
    const { mutate: saveStep } = updateOnboarding
    React.useEffect(() => {
        if (!isJustConnected) return
        const timer = window.setTimeout(() => {
            setIsJustConnected(false)
            setStep('start')
            saveStep({ step: 'start' })
        }, CONNECTED_MS)
        return () => window.clearTimeout(timer)
    }, [isJustConnected, saveStep])

    // a finished user has nothing to do here
    React.useEffect(() => {
        if (state?.completedAt) {
            navigate(redirectTarget, { replace: true })
        }
    }, [state?.completedAt, navigate, redirectTarget])

    // Home opens with the newest one picked. On from step 1, so the list loads again after Add
    const repoList = useConnectedRepos({
        enabled: step !== null,
        isGithubConnected: Boolean(state?.githubApp),
    })

    const goTo = (next: OnboardingStep) => {
        setIsJustConnected(false)
        setStep(next)
        saveStep({ step: next })
    }

    const finish = async () => {
        setFinishError(null)
        try {
            await completeOnboarding.mutateAsync()
            navigate(redirectTarget, { replace: true })
            return true
        } catch {
            setFinishError('Could not save your setup')
            return false
        }
    }

    // the web card: Home opens with the repository updated last, which the user can remove. A user
    // who came for another page, or whose list has not loaded, gets the page as it is
    const continueWithWeb = async () => {
        const [newestRepo] = repoList.repos
        const isDone = await finish()
        if (isDone && newestRepo && redirectTarget === '/') requestHomePrefill({ repo: newestRepo })
    }

    const stepIndex = step ? ONBOARDING_STEPS.indexOf(step) : 0

    const goNext = () => {
        const next = ONBOARDING_STEPS[stepIndex + 1]
        if (next) {
            goTo(next)
        } else {
            void finish()
        }
    }

    const goBack = () => {
        const previous = ONBOARDING_STEPS[stepIndex - 1]
        if (previous) goTo(previous)
    }

    const connectGithub = async () => {
        setIsConnectingGithub(true)
        try {
            // save the step first, so the return from GitHub opens the next one
            await updateOnboarding.mutateAsync({ step: 'github' })
        } catch {
            // Intentionally ignored: the install still works, the user just lands on step 1 again
        }
        window.location.href = profileAPI.getGithubConnectUrl()
    }

    if (isLoading || (state && step === null)) {
        return <LogoLoader />
    }

    if (error || !state || !step) {
        return (
            <div className="fixed inset-0 z-[100] bg-[#141414] flex flex-col items-center justify-center font-sans p-6">
                <div className="w-full max-w-[340px] flex flex-col items-center gap-4 text-center">
                    <p className="text-[13px] text-[#8F8E8D]">
                        December could not load your setup.
                    </p>
                    <button
                        type="button"
                        onClick={() => void refetch()}
                        className={authPrimaryButtonClass}
                    >
                        Try again
                    </button>
                </div>
            </div>
        )
    }

    return (
        <div className="fixed inset-0 z-[100] bg-[#141414] flex flex-col font-sans overflow-y-auto">
            <div className="px-6 pt-5">
                <OnboardingTopBar
                    stepIndex={stepIndex}
                    stepCount={ONBOARDING_STEPS.length}
                    onBack={goBack}
                    // step 1 has Skip under its button (O-A, 29 Dec 2026)
                    onSkip={step === 'github' ? null : goNext}
                />
            </div>

            {/* step 1 is in the middle of the screen, not of the space under the top bar: the space
                at the bottom is 48px higher, as high as that bar */}
            <div
                className={`flex-1 flex items-center justify-center p-6 md:p-10 ${
                    step === 'github' ? 'pb-[72px] md:pb-[88px]' : ''
                }`}
            >
                <div
                    key={step}
                    className={`w-full animate-fade-in ${step === 'start' ? 'max-w-[760px]' : 'max-w-[340px]'}`}
                >
                    <h1 className="mb-5 text-center font-sans text-[17px] font-medium tracking-[-0.015em] text-white">
                        {STEP_TITLES[step]}
                    </h1>

                    {step === 'github' && (
                        <OnboardingGithubStep
                            state={state}
                            isConnecting={isConnectingGithub}
                            isJustConnected={isJustConnected}
                            problem={githubProblem}
                            isRequested={isGithubRequested}
                            onReturnFromAdd={() => void repoList.refetch()}
                            onConnect={() => void connectGithub()}
                            onContinue={goNext}
                        />
                    )}

                    {step === 'start' && (
                        <OnboardingStartStep
                            isFinishing={completeOnboarding.isPending}
                            onContinueWithWeb={() => void continueWithWeb()}
                        />
                    )}

                    {finishError && (
                        <p className="mt-3 font-sans text-[13px] text-[#F87171] text-center">
                            {finishError}
                        </p>
                    )}
                </div>
            </div>
        </div>
    )
}
