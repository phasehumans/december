import { useGoogleLogin } from '@react-oauth/google'
import { useMutation } from '@tanstack/react-query'
import React from 'react'

import { authAPI } from '@/features/auth/api/auth'
import {
    GOOGLE_FAILED,
    getAuthErrorMessage,
    getExistingAccountErrorMessage,
    isAccountExistsError,
} from '@/features/auth/authErrors'
import { githubOAuth } from '@/features/auth/githubOAuth'
import { getGithubClientId } from '@/shared/config/env'

type UseAuthMutationsOptions = {
    // the sign-up code was emailed
    onCodeSent: () => void
    // sign up with an email that has an account, and its password did not sign in
    onExistingAccount: () => void
    onAuthSuccess: () => void
    // forgot password: the reset code was emailed, the code is right, the password is set
    onResetCodeSent: () => void
    onResetCodeChecked: () => void
    onPasswordReset: () => void
    setErrorMessage: (message: string | null) => void
}

export const useAuthMutations = ({
    onCodeSent,
    onExistingAccount,
    onAuthSuccess,
    onResetCodeSent,
    onResetCodeChecked,
    onPasswordReset,
    setErrorMessage,
}: UseAuthMutationsOptions) => {
    const onError = (error: unknown) => {
        setErrorMessage(getAuthErrorMessage(error))
    }
    const succeedWith = (next: () => void) => () => {
        setErrorMessage(null)
        next()
    }

    // a person with an account often fills in the sign-up form: the same email and password
    // sign them in, and only a sign-in that fails shows the sign-in form
    const existingAccountMutation = useMutation({
        mutationFn: authAPI.login,
        onSuccess: succeedWith(onAuthSuccess),
        onError: (error) => {
            onExistingAccount()
            setErrorMessage(getExistingAccountErrorMessage(error))
        },
    })

    const signupMutation = useMutation({
        mutationFn: authAPI.signup,
        onSuccess: succeedWith(onCodeSent),
        onError: (error, input) => {
            if (isAccountExistsError(error)) {
                existingAccountMutation.mutate(input)
                return
            }
            onError(error)
        },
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
            setErrorMessage(getAuthErrorMessage(error))
        },
    })

    const githubMutation = useMutation({
        mutationFn: authAPI.github,
        onSuccess: () => {
            setErrorMessage(null)
            onAuthSuccess()
        },
        onError: (error) => {
            setErrorMessage(getAuthErrorMessage(error))
        },
    })

    // U6: the Google window is open and has not answered yet ("Opening Google…")
    const [isGoogleOpening, setIsGoogleOpening] = React.useState(false)

    const openGoogle = useGoogleLogin({
        flow: 'auth-code',
        onSuccess: (codeResponse) => {
            setIsGoogleOpening(false)
            googleMutation.mutate({ code: codeResponse.code })
        },
        onError: (errorResponse) => {
            setIsGoogleOpening(false)
            console.error('Google OAuth error:', errorResponse)
            setErrorMessage(
                errorResponse?.error === 'access_denied'
                    ? 'Google sign-in was cancelled.'
                    : GOOGLE_FAILED
            )
        },
        onNonOAuthError: (nonOAuthError) => {
            setIsGoogleOpening(false)
            if (nonOAuthError.type === 'popup_closed') {
                return
            }
            console.error('Google OAuth non-oauth error:', nonOAuthError)
        },
    })

    const googleLogin = () => {
        // with no Google script on the page nothing opens, so the button keeps its words
        if ('google' in window) setIsGoogleOpening(true)
        openGoogle()
    }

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
        existingAccountMutation.isPending ||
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
        isGoogleOpening,
        githubMutation,
        githubLogin,
        isAuthPending,
    }
}
