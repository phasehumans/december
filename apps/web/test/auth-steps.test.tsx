import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { GoogleOAuthProvider } from '@react-oauth/google'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, fireEvent, cleanup, act, waitFor } = await import('@testing-library/react')

// loaded after the DOM is there (react-dom reads input events at load time)
const { AuthModal } = await import('../src/features/auth/components/AuthModal')
const { AuthModalAuthStep } = await import('../src/features/auth/components/AuthModalAuthStep')
const { authAPI } = await import('../src/features/auth/api/auth')
const { ApiError } = await import('../src/shared/api/client')

const spies: { mockRestore: () => void }[] = []

afterEach(() => {
    cleanup()
    spies.splice(0).forEach((s) => s.mockRestore())
})

const show = (
    props: { mode?: 'login' | 'signup'; onClose?: () => void; onAuthSuccess?: () => void } = {}
) =>
    render(
        <GoogleOAuthProvider clientId="test-client-id">
            <QueryClientProvider
                client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
            >
                <AuthModal
                    isOpen
                    initialMode={props.mode ?? 'signup'}
                    onClose={props.onClose}
                    onAuthSuccess={props.onAuthSuccess ?? (() => {})}
                />
            </QueryClientProvider>
        </GoogleOAuthProvider>
    )

const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } })

const box = (n: number) => screen.getByLabelText(`Digit ${n}`) as HTMLInputElement
const boxes = () => [1, 2, 3, 4, 5, 6].map((n) => box(n).value)

/** sign up to the code step; the sign-up call is answered here */
const openCodeStep = async () => {
    const signup = spyOn(authAPI, 'signup').mockResolvedValue({ message: 'sent' } as never)
    spies.push(signup)
    show()
    type('Email address', 'sam@example.com')
    type('Password', 'long-password')
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Sign up' }))
    })
    await screen.findByText('Verify your email')
    return signup
}

const paste = (n: number, text: string) =>
    fireEvent.paste(box(n), { clipboardData: { getData: () => text } })

describe('sign-in page', () => {
    test('U1: Escape closes it, as the × does', () => {
        const onClose = mock(() => {})
        show({ onClose })
        fireEvent.keyDown(document, { key: 'Escape' })
        expect(onClose).toHaveBeenCalledTimes(1)
    })

    test('U1: a page with no × stays on Escape', () => {
        show()
        fireEvent.keyDown(document, { key: 'Escape' })
        expect(screen.getByLabelText('Email address')).toBeDefined()
    })

    test('U2: the fields are read-only, not off, while the check runs, and the cursor goes back to the password after a wrong one', async () => {
        let fail: (error: Error) => void = () => {}
        spies.push(
            spyOn(authAPI, 'login').mockImplementation(
                () => new Promise<void>((_, reject) => (fail = reject)) as never
            )
        )
        show({ mode: 'login' })
        type('Email address', 'sam@example.com')
        type('Password', 'wrong-password')
        const submit = screen.getByRole('button', { name: 'Sign in' })
        submit.focus()
        await act(async () => {
            fireEvent.click(submit)
        })
        const email = screen.getByLabelText('Email address') as HTMLInputElement
        const password = screen.getByLabelText('Password') as HTMLInputElement
        expect(email.disabled).toBe(false)
        expect(password.disabled).toBe(false)
        expect(email.readOnly).toBe(true)
        expect(password.readOnly).toBe(true)
        await act(async () => {
            fail(new ApiError('Wrong email or password.', 401))
        })
        await screen.findByText('Wrong email or password.')
        expect(password.readOnly).toBe(false)
        expect(document.activeElement).toBe(password)
    })

    /** sign up with an email that has an account; login answers the sign-in that follows */
    const signUpWithExistingAccount = async (login: () => Promise<unknown>) => {
        const onAuthSuccess = mock(() => {})
        const loginSpy = spyOn(authAPI, 'login').mockImplementation(login as never)
        spies.push(
            loginSpy,
            spyOn(authAPI, 'signup').mockRejectedValue(
                new ApiError('An account with this email already exists. Sign in instead.', 409)
            )
        )
        show({ onAuthSuccess })
        type('Email address', 'sam@example.com')
        type('Password', 'long-password')
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Sign up' }))
        })
        return { onAuthSuccess, loginSpy }
    }

    const isSignInForm = () => screen.queryByText('Forgot password?') !== null

    test('sign up with an account that exists signs in when the password is right', async () => {
        const { onAuthSuccess, loginSpy } = await signUpWithExistingAccount(async () => ({}))
        await waitFor(() => expect(onAuthSuccess).toHaveBeenCalledTimes(1))
        expect(loginSpy).toHaveBeenCalledTimes(1)
        expect(loginSpy.mock.calls[0][0]).toEqual({
            email: 'sam@example.com',
            password: 'long-password',
        })
        expect(isSignInForm()).toBe(false)
    })

    test('sign up with an account that exists and a wrong password shows the sign-in form', async () => {
        const { onAuthSuccess } = await signUpWithExistingAccount(async () => {
            throw new ApiError('Wrong email or password.', 401)
        })
        await screen.findByText('You already have an account, but this password is wrong.')
        expect(isSignInForm()).toBe(true)
        expect((screen.getByLabelText('Email address') as HTMLInputElement).value).toBe(
            'sam@example.com'
        )
        expect(onAuthSuccess).not.toHaveBeenCalled()
    })

    test('sign up with a GitHub or Google account shows what the server says about it', async () => {
        const line =
            'This account has no password yet. Continue with GitHub or Google, or use Forgot password to set one.'
        await signUpWithExistingAccount(async () => {
            throw new ApiError(line, 401)
        })
        await screen.findByText(line)
        expect(isSignInForm()).toBe(true)
    })

    test('U3: a space or a letter does not fill a code box', async () => {
        await openCodeStep()
        fireEvent.change(box(1), { target: { value: '1' } })
        fireEvent.change(box(2), { target: { value: ' ' } })
        fireEvent.change(box(2), { target: { value: 'a' } })
        expect(boxes()).toEqual(['1', '', '', '', '', ''])
        expect(
            (screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled
        ).toBe(true)
    })

    test('U3: paste works in any box and keeps the digits only', async () => {
        const verify = spyOn(authAPI, 'verifySignup').mockImplementation(
            () => new Promise(() => {}) as never
        )
        spies.push(verify)
        await openCodeStep()
        // a part of a code goes in from the box it was pasted in
        paste(3, '4 5')
        expect(boxes()).toEqual(['', '', '4', '5', '', ''])
        expect(verify).not.toHaveBeenCalled()
        // a whole code fills all six boxes from any box, and is sent (U4)
        await act(async () => {
            paste(4, '123 456')
        })
        expect(boxes()).toEqual(['1', '2', '3', '4', '5', '6'])
        expect(verify.mock.calls[0][0]).toEqual({ email: 'sam@example.com', otp: '123456' })
    })

    test('U4: the 6th digit sends the code', async () => {
        const verify = spyOn(authAPI, 'verifySignup').mockImplementation(
            () => new Promise(() => {}) as never
        )
        spies.push(verify)
        await openCodeStep()
        for (const n of [1, 2, 3, 4, 5]) {
            fireEvent.change(box(n), { target: { value: String(n) } })
        }
        expect(verify).not.toHaveBeenCalled()
        await act(async () => {
            fireEvent.change(box(6), { target: { value: '6' } })
        })
        expect(verify).toHaveBeenCalledTimes(1)
        expect(verify.mock.calls[0][0]).toEqual({ email: 'sam@example.com', otp: '123456' })
        expect(screen.getByRole('button', { name: 'Verifying…' })).toBeDefined()
    })

    test('U4: "Resend code" says "Code sent" and puts the cursor in box 1', async () => {
        const signup = await openCodeStep()
        expect(screen.queryByText('Code sent')).toBeNull()
        fireEvent.change(box(1), { target: { value: '1' } })
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Resend code' }))
        })
        expect(signup).toHaveBeenCalledTimes(2)
        expect((await screen.findByRole('status')).textContent).toBe('Code sent')
        expect(boxes()).toEqual(['', '', '', '', '', ''])
        await waitFor(() => expect(document.activeElement).toBe(box(1)))
    })

    test('U7: "Set a new password" has the eye of the sign-in form in both fields', async () => {
        spies.push(
            spyOn(authAPI, 'requestPasswordReset').mockResolvedValue({ message: 'ok' } as never),
            spyOn(authAPI, 'verifyPasswordResetCode').mockResolvedValue({
                message: 'ok',
            } as never)
        )
        show({ mode: 'login' })
        fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }))
        type('Email address', 'sam@example.com')
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Send code' }))
        })
        await screen.findByLabelText('Digit 1')
        await act(async () => {
            paste(1, '123456')
        })
        const first = (await screen.findByLabelText('New password')) as HTMLInputElement
        const second = screen.getByLabelText('Confirm new password') as HTMLInputElement
        const eyes = screen.getAllByRole('button', { name: 'Show password' })
        expect(eyes).toHaveLength(2)
        expect(first.type).toBe('password')
        fireEvent.click(eyes[0]!)
        expect(first.type).toBe('text')
        expect(second.type).toBe('password')
    })

    test('U6: the GitHub and Google buttons say "Opening …" while they open', () => {
        const onGithubLogin = mock(() => {})
        const stepProps = {
            authMode: 'login' as const,
            email: '',
            password: '',
            notice: null,
            errorMessage: null,
            isAuthPending: false,
            isGooglePending: false,
            isGithubPending: false,
            onEmailChange: () => {},
            onPasswordChange: () => {},
            onForgotPassword: () => {},
            onGoogleLogin: () => {},
            onGithubLogin,
            onSubmit: () => {},
            onToggleAuthMode: () => {},
        }
        const { rerender } = render(<AuthModalAuthStep {...stepProps} />)
        fireEvent.click(screen.getByRole('button', { name: 'Continue with GitHub' }))
        expect(onGithubLogin).toHaveBeenCalledTimes(1)
        const github = screen.getByRole('button', { name: 'Opening GitHub…' })
        expect((github as HTMLButtonElement).disabled).toBe(true)

        expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeDefined()
        rerender(<AuthModalAuthStep {...stepProps} isGoogleOpening />)
        expect(screen.getByRole('button', { name: 'Opening Google…' })).toBeDefined()
        rerender(<AuthModalAuthStep {...stepProps} isAuthPending isGooglePending />)
        expect(screen.getByRole('button', { name: 'Opening Google…' })).toBeDefined()
    })
})
