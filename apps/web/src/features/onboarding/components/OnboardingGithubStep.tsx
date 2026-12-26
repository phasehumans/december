import { Check } from 'lucide-react'
import React from 'react'

import type { OnboardingState } from '@/features/onboarding/api/onboarding'

import { AuthModalGithubIcon } from '@/features/auth/components/AuthModalGithubIcon'
import { authButtonClass, authPrimaryButtonClass } from '@/features/auth/components/authModalStyles'

interface OnboardingGithubStepProps {
    state: OnboardingState
    isConnecting: boolean
    onConnect: () => void
    onContinue: () => void
}

export const OnboardingGithubStep: React.FC<OnboardingGithubStepProps> = ({
    state,
    isConnecting,
    onConnect,
    onContinue,
}) => {
    if (state.steps.github) {
        return (
            <div className="flex flex-col gap-2">
                <div className="grid grid-cols-[16px_1fr_auto] items-center gap-2.5 h-9 px-3.5 rounded-md border border-[#2A2A2A] bg-[#1e1e1e] text-[13px]">
                    <span className="text-white">
                        <AuthModalGithubIcon />
                    </span>
                    <span className="font-medium text-white truncate">
                        {state.github?.accountLogin || 'GitHub'}
                    </span>
                    <Check size={14} className="text-[#4ADE80]" aria-label="Connected" />
                </div>
                <button type="button" onClick={onContinue} className={authPrimaryButtonClass}>
                    Continue
                </button>
            </div>
        )
    }

    return (
        <div className="flex flex-col">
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
                    {/* U8: the same name as on step 2. the one Skip is in the top bar */}
                    <span>{isConnecting ? 'Opening GitHub…' : 'Connect GitHub'}</span>
                </button>
            </div>
        </div>
    )
}
