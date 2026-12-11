import { Eye, EyeOff } from 'lucide-react'
import React from 'react'

import { AuthModalBrand } from './AuthModalBrand'
import { AuthModalGithubIcon } from './AuthModalGithubIcon'
import { AuthModalGoogleIcon } from './AuthModalGoogleIcon'
import {
    authButtonClass,
    authInputClass,
    authPrimaryButtonClass,
    authTextLinkClass,
} from './authModalStyles'

import type { AuthModalAuthStepProps } from '@/features/auth/types'

import { getWebUrl } from '@/shared/config/env'

const legalLinkClass =
    'text-[#a3a3a3] hover:text-white underline-offset-2 hover:underline transition-colors'

// on a phone the keyboard would cover the GitHub and Google buttons, so only a mouse
// or trackpad starts with the cursor in the email box
const startsInEmail = () =>
    typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches

export const AuthModalAuthStep: React.FC<AuthModalAuthStepProps> = ({
    authMode,
    email,
    password,
    notice,
    errorMessage,
    isAuthPending,
    isGooglePending,
    isGithubPending,
    onEmailChange,
    onPasswordChange,
    onForgotPassword,
    onGoogleLogin,
    onGithubLogin,
    onSubmit,
    onToggleAuthMode,
}) => {
    const isSignup = authMode === 'signup'
    const [showPassword, setShowPassword] = React.useState(false)
    const emailRef = React.useRef<HTMLInputElement>(null)

    React.useEffect(() => {
        if (startsInEmail()) {
            emailRef.current?.focus()
        }
    }, [])

    return (
        <div className="flex flex-col">
            <div className="flex flex-col items-center text-center mb-6">
                <AuthModalBrand />
                <p className="mt-3 font-sans text-xs sm:text-[13px] text-[#888888]">
                    {isSignup ? 'Already have an account?' : "Don't have an account?"}{' '}
                    <button type="button" onClick={onToggleAuthMode} className={authTextLinkClass}>
                        {isSignup ? 'Log in' : 'Sign up'}
                    </button>
                </p>
            </div>

            <div className="flex flex-col gap-2">
                <button
                    type="button"
                    onClick={onGithubLogin}
                    disabled={isAuthPending || isGithubPending}
                    className={authButtonClass}
                >
                    <div className="absolute left-3.5 w-4 h-4 flex items-center justify-center">
                        <AuthModalGithubIcon />
                    </div>
                    <span>Continue with GitHub</span>
                </button>

                <button
                    type="button"
                    onClick={onGoogleLogin}
                    disabled={isAuthPending || isGooglePending}
                    className={authButtonClass}
                >
                    <div className="absolute left-3.5 w-4 h-4 flex items-center justify-center">
                        <AuthModalGoogleIcon />
                    </div>
                    <span>Continue with Google</span>
                </button>
            </div>

            <div className="flex items-center my-4">
                <div className="flex-1 border-t border-[#262626]"></div>
                <span className="px-3 font-sans text-[11px] text-[#737373] uppercase tracking-wider">
                    or
                </span>
                <div className="flex-1 border-t border-[#262626]"></div>
            </div>

            <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2.5">
                <input
                    ref={emailRef}
                    id="auth-email"
                    aria-label="Email address"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="chetan@trydecember.com"
                    value={email}
                    onChange={(event) => onEmailChange(event.target.value)}
                    disabled={isAuthPending}
                    className={authInputClass}
                />

                <div className="relative">
                    <input
                        id="auth-password"
                        aria-label="Password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={isSignup ? 8 : undefined}
                        autoComplete={isSignup ? 'new-password' : 'current-password'}
                        placeholder="Password"
                        value={password}
                        onChange={(event) => onPasswordChange(event.target.value)}
                        disabled={isAuthPending}
                        className={`${authInputClass} pr-9`}
                    />
                    <button
                        type="button"
                        onClick={() => setShowPassword((shown) => !shown)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#737373] hover:text-[#EDEDED] transition-colors cursor-pointer"
                    >
                        {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                </div>

                {!isSignup && (
                    <button
                        type="button"
                        onClick={onForgotPassword}
                        disabled={isAuthPending}
                        className="self-end font-sans text-xs text-[#888888] hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                    >
                        Forgot password?
                    </button>
                )}

                {notice && !errorMessage && (
                    <p className="font-sans text-xs text-[#888888] px-1 text-center">{notice}</p>
                )}

                {errorMessage && (
                    <p className="font-sans text-xs text-red-400 px-1 text-center">
                        {errorMessage}
                    </p>
                )}

                <button
                    type="submit"
                    disabled={isAuthPending || email.trim().length === 0 || password.length === 0}
                    className={`${authPrimaryButtonClass} mt-0.5`}
                >
                    {isAuthPending ? 'Please wait...' : isSignup ? 'Sign up' : 'Log in'}
                </button>
            </form>

            <p className="mt-5 text-[11px] font-sans text-[#737373] text-center leading-relaxed">
                By continuing, you agree to our{' '}
                <a
                    href={`${getWebUrl()}/terms`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={legalLinkClass}
                >
                    Terms
                </a>{' '}
                and{' '}
                <a
                    href={`${getWebUrl()}/privacy`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={legalLinkClass}
                >
                    Privacy Policy
                </a>
                .
            </p>
        </div>
    )
}
