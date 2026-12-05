import { useGoogleLogin } from '@react-oauth/google'
import { useMutation } from '@tanstack/react-query'

import { authAPI } from '@/features/auth/api/auth'
import { githubOAuth } from '@/features/auth/githubOAuth'
import { ApiError } from '@/shared/api/client'
import { getGithubClientId } from '@/shared/config/env'

type UseAuthMutationsOptions = {
    // the sign-up code was emailed
    onCodeSent: () => void
    onAuthSuccess: () => void
    // forgot password: the reset code was emailed, the code is right, the password is set
    onResetCodeSent: () => void
    onResetCodeChecked: () => void
    onPasswordReset: () => void
    setErrorMessage: (message: string | null) => void
}

const getErrorMessage = (error: unknown) => {
    // check for apierror with zod validation details (fielderrors object)
    if (
        error &&
        typeof error === 'object' &&
        'details' in error &&
        error.details &&
        typeof error.details === 'object'
    ) {
        const details = error.details as Record<string, string[]>
        const messages: string[] = []
        for (const field of Object.keys(details)) {
            const fieldErrors = details[field]
            if (Array.isArray(fieldErrors)) {
                messages.push(...fieldErrors)
            }
        }
        if (messages.length > 0) {
            return messages.join('. ')
        }
    }

    if (error instanceof ApiError) {
        if (error.status === 429) {
            // The server says why: too many wrong codes, resend wait, or the rate limit.
            return error.message || 'Too many requests. Please wait a moment and try again.'
        }
        return error.message
    }

    if (error instanceof Error) {
        if (error.message.toLowerCase() === 'validation failed') {
            return 'Something went wrong. Please try again.'
        }
        if (error.message.toLowerCase().includes('rate limit')) {
            return 'Too many requests. Please wait a moment and try again.'
        }
        return error.message
    }

    return 'Something went wrong. Please try again.'
}

export const useAuthMutations = ({
    onCodeSent,
    onAuthSuccess,
    onResetCodeSent,
    onResetCodeChecked,
    onPasswordReset,
    setErrorMessage,
}: UseAuthMutationsOptions) => {
    const onError = (error: unknown) => {
        setErrorMessage(getErrorMessage(error))
    }
    const succeedWith = (next: () => void) => () => {
        setErrorMessage(null)
        next()
    }

    const signupMutation = useMutation({
        mutationFn: authAPI.signup,
        onSuccess: succeedWith(onCodeSent),
        onError,
    })

    const verifySignupMutation = useMutation({
        mutationFn: authAPI.verifySignup,
        onSuccess: succeedWith(onAuthSuccess),
        onError,
    })

    const loginMutation = useMutation({
        mutationFn: authAPI.login,
        onSuccess: succeedWith(onAuthSuccess),
        onError,
    })

    const resetRequestMutation = useMutation({
        mutationFn: authAPI.requestPasswordReset,
        onSuccess: succeedWith(onResetCodeSent),
        onError,
    })

    const resetVerifyMutation = useMutation({
        mutationFn: authAPI.verifyPasswordResetCode,
        onSuccess: succeedWith(onResetCodeChecked),
        onError,
    })

    const resetPasswordMutation = useMutation({
        mutationFn: authAPI.resetPassword,
        onSuccess: succeedWith(onPasswordReset),
        onError,
    })

    const googleMutation = useMutation({
        mutationFn: authAPI.google,
        onSuccess: () => {
            setErrorMessage(null)
            onAuthSuccess()
        },
        onError: (error) => {
            setErrorMessage(getErrorMessage(error))
        },
    })

    const githubMutation = useMutation({
        mutationFn: authAPI.github,
        onSuccess: () => {
            setErrorMessage(null)
            onAuthSuccess()
        },
        onError: (error) => {
            setErrorMessage(getErrorMessage(error))
        },
    })

    const googleLogin = useGoogleLogin({
        flow: 'auth-code',
        onSuccess: (codeResponse) => {
            googleMutation.mutate({ code: codeResponse.code })
        },
        onError: (errorResponse) => {
            console.error('Google OAuth error:', errorResponse)
            if (errorResponse?.error_description) {
                setErrorMessage(errorResponse.error_description)
            } else {
                setErrorMessage('Google Login Failed')
            }
        },
        onNonOAuthError: (nonOAuthError) => {
            if (nonOAuthError.type === 'popup_closed') {
                return
            }
            console.error('Google OAuth non-oauth error:', nonOAuthError)
        },
    })

    const githubLogin = () => {
        const clientId = getGithubClientId()
        const origin =
            typeof window !== 'undefined' &&
            window.location.origin &&
            window.location.origin !== 'null'
                ? window.location.origin
                : ''
        const params = new URLSearchParams({
            client_id: clientId,
            state: githubOAuth.begin(window.location),
            scope: 'read:user user:email',
        })
        if (origin) {
            params.set('redirect_uri', `${origin}/github/callback`)
        }
        window.location.href = `https://github.com/login/oauth/authorize?${params.toString()}`
    }

    const isAuthPending =
        signupMutation.isPending ||
        loginMutation.isPending ||
        googleMutation.isPending ||
        githubMutation.isPending

    return {
        signupMutation,
        verifySignupMutation,
        loginMutation,
        resetRequestMutation,
        resetVerifyMutation,
        resetPasswordMutation,
        googleMutation,
        googleLogin,
        githubMutation,
        githubLogin,
        isAuthPending,
    }
}
