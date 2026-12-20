import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { describe, expect, it, afterEach, mock } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, cleanup, fireEvent } = await import('@testing-library/react')

import { AuthModalAuthStep } from '@/features/auth/components/AuthModalAuthStep'
import { AuthModalOtpStep } from '@/features/auth/components/AuthModalOtpStep'

describe('Auth Flow Typography & Landing Page Font Alignment', () => {
    afterEach(() => {
        cleanup()
    })

    it('index.html serves Geist and Geist Mono itself, with no Google Fonts', () => {
        const html = readFileSync(join(__dirname, '../src/index.html'), 'utf-8')
        expect(html).toContain("font-family: 'Geist';")
        expect(html).toContain("font-family: 'Geist Mono';")
        expect(html).toContain("url('/assets/fonts/Geist-latin.woff2')")
        expect(html).toContain("url('/assets/fonts/GeistMono-latin.woff2')")
        expect(html).not.toContain('fonts.googleapis.com')
        expect(html).not.toContain('Inter')
        for (const file of [
            'Geist-latin.woff2',
            'Geist-latin-ext.woff2',
            'GeistMono-latin.woff2',
            'GeistMono-latin-ext.woff2',
            'GeistMono-symbols.woff2',
        ]) {
            expect(existsSync(join(__dirname, '../assets/fonts', file))).toBe(true)
        }
    })

    it('index.css configures Geist as primary sans and Geist Mono as mono', () => {
        const css = readFileSync(join(__dirname, '../src/index.css'), 'utf-8')
        expect(css).toContain("--font-sans: 'Geist'")
        expect(css).not.toContain('Inter')
        expect(css).toContain("--font-mono: 'Geist Mono'")
    })

    const renderAuthStep = (
        overrides: Partial<React.ComponentProps<typeof AuthModalAuthStep>> = {}
    ) =>
        render(
            <AuthModalAuthStep
                authMode="signup"
                email=""
                password=""
                notice={null}
                errorMessage={null}
                isAuthPending={false}
                isGooglePending={false}
                isGithubPending={false}
                onEmailChange={() => {}}
                onPasswordChange={() => {}}
                onForgotPassword={() => {}}
                onGoogleLogin={() => {}}
                onGithubLogin={() => {}}
                onSubmit={() => {}}
                onToggleAuthMode={() => {}}
                {...overrides}
            />
        )

    it('AuthModalAuthStep shows the December mark with the sign in link under it', () => {
        const { container } = renderAuthStep()

        // the header is the logo only since d4c7f998 (#629): no "December" heading text
        const mark = screen.getByRole('img', { name: 'December' })
        expect(mark.querySelector('svg')).not.toBeNull()
        expect(mark.textContent).toBe('')
        expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
        expect(container.querySelector('button[type="submit"]')?.textContent).toBe('Sign up')

        // grey legal links that underline only on hover, so Sign in is the one bright link
        for (const name of ['Terms', 'Privacy policy']) {
            const link = screen.getByRole('link', { name })
            expect(link.className).toContain('text-[#a3a3a3]')
            expect(link.className).toContain('hover:underline')
            expect(link.className.split(' ')).not.toContain('underline')
        }

        const loginLink = screen.getByRole('button', { name: 'Sign in' })
        expect(loginLink.className).toContain('text-white')
        expect(loginLink.className).not.toContain('text-[#87b2f4]')
        expect(loginLink.className).not.toContain('underline')
        // the sign in link comes after the mark
        expect(
            mark.compareDocumentPosition(loginLink) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy()
    })

    it('AuthModalAuthStep orders GitHub, Google with one compact style', () => {
        renderAuthStep()

        const buttons = [/Continue with GitHub/i, /Continue with Google/i].map((name) =>
            screen.getByRole('button', { name })
        )
        for (let i = 0; i < buttons.length - 1; i++) {
            expect(
                buttons[i]!.compareDocumentPosition(buttons[i + 1]!) &
                    Node.DOCUMENT_POSITION_FOLLOWING
            ).toBeTruthy()
        }
        for (const button of buttons) {
            expect(button.className).toBe(buttons[0]!.className)
            expect(button.className).toContain('font-sans')
            expect(button.className).toContain('h-9')
            expect(button.className).toContain('rounded-md')
            expect(button.className).not.toContain('bg-white')
        }
    })

    it('AuthModalAuthStep sign in asks for email and password, with forgot password', () => {
        const { container } = renderAuthStep({ authMode: 'login' })

        expect(screen.getByLabelText(/Email address/i)).toBeDefined()
        expect(container.querySelector('input[type="password"]')).not.toBeNull()
        expect(screen.getByText(/Forgot password/i)).toBeDefined()
        expect(screen.getByRole('button', { name: 'Sign up' })).toBeDefined()
        expect(container.querySelector('button[type="submit"]')?.textContent).toBe('Sign in')
        expect(screen.getByText(/By continuing, you agree to our/i)).toBeDefined()
    })

    it('AuthModalAuthStep sign up has a password and no forgot password link', () => {
        const { container } = renderAuthStep({ authMode: 'signup' })

        expect(container.querySelector('input[type="password"]')).not.toBeNull()
        expect(screen.queryByText(/Forgot password/i)).toBeNull()
    })

    it('AuthModalAuthStep has no ChatGPT sign-in', () => {
        renderAuthStep()

        expect(screen.queryByRole('button', { name: /ChatGPT/i })).toBeNull()
    })

    it('AuthModalOtpStep shows the email and offers resend and a different email', () => {
        const onResend = mock(() => {})
        render(
            <AuthModalOtpStep
                email="you@example.com"
                title="Verify your email"
                otp={['', '', '', '', '', '']}
                errorMessage={null}
                isPending={false}
                isResendPending={false}
                onChangeOtp={() => {}}
                onKeyDown={() => {}}
                onPaste={() => {}}
                onSubmit={() => {}}
                onResend={onResend}
                onBack={() => {}}
                setOtpInputRef={() => {}}
            />
        )

        expect(screen.getByText('you@example.com')).toBeDefined()
        fireEvent.click(screen.getByRole('button', { name: 'Resend code' }))
        expect(onResend).toHaveBeenCalled()
        expect(screen.getByRole('button', { name: 'Use a different email' })).toBeDefined()
    })

    it('GithubCallback error state follows the sign-up page: logo, one red line, one button', async () => {
        const { MemoryRouter } = await import('react-router-dom')
        const { GithubCallback } = await import('@/features/auth/components/GithubCallback')

        // the page reads the reason from the address
        const happyDOM = (window as unknown as { happyDOM: { setURL: (url: string) => void } })
            .happyDOM
        const originalUrl = window.location.href
        try {
            happyDOM.setURL(
                'http://localhost/github/callback?error=access_denied&error_description=GitHub+OAuth+failed'
            )

            const { container } = render(
                <MemoryRouter>
                    <GithubCallback />
                </MemoryRouter>
            )

            // no heading and no close button: the reason is the one line under the logo
            expect(screen.queryByRole('heading')).toBeNull()
            expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
            const reason = screen.getByRole('alert')
            // GitHub's own error text is not shown: a cancel gets a plain line
            expect(reason.textContent).toBe('GitHub sign-in was cancelled.')
            expect(reason.className).toContain('text-[#F87171]')
            expect(container.querySelector('svg')?.getAttribute('class')).toContain('w-[36px]')

            // the one action is the light button of the sign-up page
            const retry = screen.getByRole('button', { name: 'Try again' })
            expect(retry.className).toContain('bg-[#EDEDED]')
            expect(retry.className).toContain('h-9')
            expect(retry.className).toContain('rounded-md')
        } finally {
            happyDOM.setURL(originalUrl)
        }
    })
})
