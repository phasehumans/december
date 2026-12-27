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
import { AuthPasswordField } from './AuthPasswordField'

import type { AuthModalAuthStepProps } from '@/features/auth/types'

import { useFocusAfterError } from '@/features/auth/hooks/useFocusAfterError'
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
    isGoogleOpening = false,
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
    const emailRef = React.useRef<HTMLInputElement>(null)
    const passwordRef = React.useRef<HTMLInputElement>(null)
    useFocusAfterError(isAuthPending, Boolean(errorMessage), () => passwordRef.current?.focus())
    // U6: the tab leaves for GitHub at once, so the button says so, as in onboarding
    const [isGithubOpening, setIsGithubOpening] = React.useState(false)

    // Back from GitHub can show this page again from the browser's memory: the button
    // must not stay on "Opening GitHub…"
    React.useEffect(() => {
        const reset = (event: PageTransitionEvent) => {
            if (event.persisted) setIsGithubOpening(false)
        }
        window.addEventListener('pageshow', reset)
        return () => window.removeEventListener('pageshow', reset)
    }, [])

    React.useEffect(() => {
        if (startsInEmail()) {
            emailRef.current?.focus()
        }
    }, [])

    return (
        <div className="flex flex-col">
            <div className="flex flex-col items-center text-center mb-6">
                <AuthModalBrand />
                <p className="mt-3 font-sans text-[13px] text-[#8F8E8D]">
                    {isSignup ? 'Already have an account?' : "Don't have an account?"}{' '}
                    <button type="button" onClick={onToggleAuthMode} className={authTextLinkClass}>
                        {isSignup ? 'Sign in' : 'Sign up'}
                    </button>
                </p>
            </div>

            <div className="flex flex-col gap-2">
                <button
                    type="button"
                    onClick={() => {
                        setIsGithubOpening(true)
                        onGithubLogin()
                    }}
                    disabled={isAuthPending || isGithubPending || isGithubOpening}
                    className={authButtonClass}
                >
                    <div className="absolute left-3.5 w-4 h-4 flex items-center justify-center">
                        <AuthModalGithubIcon />
                    </div>
                    <span>
                        {isGithubOpening || isGithubPending
                            ? 'Opening GitHub…'
                            : 'Continue with GitHub'}
                    </span>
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
                    <span>
                        {isGoogleOpening || isGooglePending
                            ? 'Opening Google…'
                            : 'Continue with Google'}
                    </span>
                </button>
            </div>

            <p className="my-2.5 text-center font-sans text-[13px] text-[#8F8E8D]">or</p>

            <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2.5">
                <input
                    ref={emailRef}
                    id="auth-email"
                    aria-label="Email address"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="Email"
                    value={email}
                    onChange={(event) => onEmailChange(event.target.value)}
                    // U2: read-only, not off, while the check runs: the cursor stays in its field
                    readOnly={isAuthPending}
                    className={authInputClass}
                />

                <AuthPasswordField
                    inputRef={passwordRef}
                    id="auth-password"
                    aria-label="Password"
                    required
                    minLength={isSignup ? 8 : undefined}
                    autoComplete={isSignup ? 'new-password' : 'current-password'}
                    placeholder="Password"
                    value={password}
                    onChange={(event) => onPasswordChange(event.target.value)}
                    readOnly={isAuthPending}
                />

                {!isSignup && (
                    <button
                        type="button"
                        onClick={onForgotPassword}
                        disabled={isAuthPending}
                        className="self-end font-sans text-[13px] text-[#8F8E8D] hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                    >
                        Forgot password?
                    </button>
                )}

                {notice && !errorMessage && (
                    <p className="font-sans text-[13px] text-[#8F8E8D] px-1 text-center">
                        {notice}
                    </p>
                )}

                {errorMessage && (
                    <p className="font-sans text-[13px] text-[#F87171] px-1 text-center">
                        {errorMessage}
                    </p>
                )}

                <button
                    type="submit"
                    disabled={isAuthPending || email.trim().length === 0 || password.length === 0}
                    className={`${authPrimaryButtonClass} mt-0.5`}
                >
                    {isAuthPending
                        ? isSignup
                            ? 'Signing up…'
                            : 'Signing in…'
                        : isSignup
                          ? 'Sign up'
                          : 'Sign in'}
                </button>
            </form>

            <p className="mt-5 text-[12px] font-sans text-[#8F8E8D] text-center leading-relaxed">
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
                    Privacy policy
                </a>
                .
            </p>
        </div>
    )
}
