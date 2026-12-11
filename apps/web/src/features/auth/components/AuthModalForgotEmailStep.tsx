import React from 'react'

import { AuthModalBrand } from './AuthModalBrand'
import { authInputClass, authPrimaryButtonClass } from './authModalStyles'

import type { AuthModalForgotEmailStepProps } from '@/features/auth/types'

export const AuthModalForgotEmailStep: React.FC<AuthModalForgotEmailStepProps> = ({
    email,
    errorMessage,
    isPending,
    onEmailChange,
    onSubmit,
    onBack,
}) => (
    <div className="flex flex-col">
        <div className="flex flex-col items-center text-center mb-6">
            <AuthModalBrand />
            <h2 className="mt-3 font-sans text-[13px] font-medium text-white">
                Reset your password
            </h2>
            <p className="mt-1 font-sans text-xs sm:text-[13px] text-[#888888]">
                We will email you a code.
            </p>
        </div>

        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2.5">
            <input
                id="forgot-email"
                aria-label="Email address"
                type="email"
                required
                autoFocus
                autoComplete="email"
                placeholder="chetan@trydecember.com"
                value={email}
                onChange={(event) => onEmailChange(event.target.value)}
                disabled={isPending}
                className={authInputClass}
            />

            {errorMessage && (
                <p className="font-sans text-xs text-red-400 px-1 text-center">{errorMessage}</p>
            )}

            <button
                type="submit"
                disabled={isPending || email.trim().length === 0}
                className={`${authPrimaryButtonClass} mt-0.5`}
            >
                {isPending ? 'Sending...' : 'Send code'}
            </button>
        </form>

        <button
            type="button"
            onClick={onBack}
            disabled={isPending}
            className="mt-5 self-center font-sans text-xs text-[#888888] hover:text-white transition-colors cursor-pointer disabled:opacity-50"
        >
            Back to log in
        </button>
    </div>
)
