import React from 'react'

import type { OnboardingState } from '@/features/onboarding/api/onboarding'

import { AuthModalGithubIcon } from '@/features/auth/components/AuthModalGithubIcon'
import { authButtonClass, authPrimaryButtonClass } from '@/features/auth/components/authModalStyles'
import { profileAPI } from '@/features/profile/api/profile'

/** the green check of a connected account. `isDrawn` draws it, for the moment after GitHub */
const ConnectedCheck: React.FC<{ isDrawn: boolean }> = ({ isDrawn }) => (
    <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="text-[#4ADE80]"
        role="img"
        aria-label="Connected"
    >
        <path
            d="M20 6 9 17l-5-5"
            pathLength={1}
            strokeDasharray={isDrawn ? 1 : undefined}
            className={isDrawn ? 'motion-safe:animate-check-draw' : undefined}
        />
    </svg>
)

interface OnboardingGithubStepProps {
    state: OnboardingState
    isConnecting: boolean
    /** the user just came back from GitHub: the account shows alone, then step 2 opens */
    isJustConnected: boolean
    /** why the last connect failed; null when it did not */
    problem: string | null
    /** an organization owner must approve the install: a note, not an error */
    isRequested: boolean
    onConnect: () => void
    onContinue: () => void
    /** the user is back from picking repositories on GitHub */
    onReturnFromAdd: () => void
}

export const OnboardingGithubStep: React.FC<OnboardingGithubStepProps> = ({
    state,
    isConnecting,
    isJustConnected,
    problem,
    isRequested,
    onConnect,
    onContinue,
    onReturnFromAdd,
}) => {
    // Add opens the install's page on GitHub in a new tab, which never comes back to December, so
    // the list loads again when the user returns to this tab (as on the Repositories page)
    const wentToGithub = React.useRef(false)
    React.useEffect(() => {
        const onFocus = () => {
            if (!wentToGithub.current) return
            wentToGithub.current = false
            onReturnFromAdd()
        }
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
    }, [onReturnFromAdd])

    const problemLine = problem && (
        <p
            role={isRequested ? 'status' : 'alert'}
            className={`mt-1 text-center text-balance text-[13px] leading-normal ${
                isRequested ? 'text-[#8F8E8D]' : 'text-[#F87171]'
            }`}
        >
            {problem}
        </p>
    )

    if (state.steps.github) {
        const canAdd = Boolean(state.githubApp) && !isJustConnected

        return (
            <div className="flex flex-col gap-2">
                <div
                    role={isJustConnected ? 'status' : undefined}
                    className="grid grid-cols-[16px_1fr_auto] items-center gap-2.5 h-10 sm:h-9 px-3.5 rounded-md border border-[#2A2A2A] bg-[#1e1e1e] text-[13px]"
                >
                    <span className="text-white">
                        <AuthModalGithubIcon />
                    </span>
                    <span className="font-medium text-white truncate">
                        {state.github?.accountLogin || 'GitHub'}
                    </span>
                    {canAdd ? (
                        <a
                            href={profileAPI.getGithubConnectUrl('add')}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => {
                                wentToGithub.current = true
                            }}
                            aria-label="Add repositories on GitHub"
                            className="text-[#8F8E8D] hover:text-white focus-visible:text-white focus-visible:underline underline-offset-4 outline-none transition-colors"
                        >
                            Add
                        </a>
                    ) : (
                        <ConnectedCheck isDrawn={isJustConnected} />
                    )}
                </div>
                {!isJustConnected && (
                    <button type="button" onClick={onContinue} className={authPrimaryButtonClass}>
                        Continue
                    </button>
                )}
                {problemLine}
            </div>
        )
    }

    return (
        <div className="flex flex-col gap-2">
            <button
                type="button"
                onClick={onConnect}
                disabled={isConnecting}
                className={authButtonClass}
            >
                <div className="absolute left-3.5 w-4 h-4 flex items-center justify-center">
                    <AuthModalGithubIcon />
                </div>
                <span>{isConnecting ? 'Opening GitHub…' : 'Connect GitHub'}</span>
            </button>
            {problemLine}
            {/* the one Skip of this step: the top bar has none here */}
            <button
                type="button"
                onClick={onContinue}
                className="h-10 w-full font-sans text-[13px] font-medium text-[#8F8E8D] hover:text-[#EDEDED] focus-visible:text-[#EDEDED] focus-visible:underline underline-offset-4 transition-colors cursor-pointer outline-none"
            >
                Skip
            </button>
        </div>
    )
}
