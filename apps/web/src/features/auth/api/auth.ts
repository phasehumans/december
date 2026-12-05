import { referralCode } from '@/features/auth/referral'
import { apiRequest } from '@/shared/api/client'

type SignupInput = {
    email: string
    password: string
}

type EmailInput = {
    email: string
}

type CodeInput = {
    email: string
    otp: string
}

type ResetPasswordInput = {
    email: string
    otp: string
    newPassword: string
}

type GoogleInput = {
    code?: string
    credential?: string
}

type GithubInput = {
    code: string
}

type AuthResult = {
    isNewUser?: boolean
}

/**
 * The calls that can make an account send the code of an invite link (/r/<code>),
 * when this browser has one. The server uses it for a new account only. After a sign-in
 * that worked the code is removed: an account that exists can never use it.
 */
const postWithReferral = async <T>(path: string, data: object) => {
    const code = referralCode.read()
    const result = await apiRequest<T>(path, {
        method: 'POST',
        includeAuth: false,
        body: JSON.stringify(code ? { ...data, referralCode: code } : data),
    })
    if (code) referralCode.clear()
    return result
}

const postPublic = <T>(path: string, data: object) =>
    apiRequest<T>(path, {
        method: 'POST',
        includeAuth: false,
        body: JSON.stringify(data),
    })

// sign up saves the password and emails a code; verifySignup makes the account
const signup = (data: SignupInput) => postPublic<{ message: string }>('/auth/signup', data)

const verifySignup = (data: CodeInput) => postWithReferral<AuthResult>('/auth/verify', data)

const login = (data: SignupInput) => postPublic<void>('/auth/login', data)

// forgot password: email a code, check it, then set the new password with it
const requestPasswordReset = (data: EmailInput) =>
    postPublic<void>('/auth/forgot-password/request', data)

const verifyPasswordResetCode = (data: CodeInput) =>
    postPublic<void>('/auth/forgot-password/verify', data)

const resetPassword = (data: ResetPasswordInput) =>
    postPublic<void>('/auth/forgot-password/reset', data)

const google = (data: GoogleInput) => {
    return postWithReferral<void>('/auth/google', data)
}

const github = (data: GithubInput) => {
    return postWithReferral<AuthResult>('/auth/github', data)
}

export const authAPI = {
    signup,
    verifySignup,
    login,
    requestPasswordReset,
    verifyPasswordResetCode,
    resetPassword,
    google,
    github,
}
