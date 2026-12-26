import type { ClipboardEvent, FormEvent, KeyboardEvent } from 'react'

export type AuthMode = 'login' | 'signup'
// otp is the sign-up code; the forgot steps are email, code, then the new password
export type AuthStep = 'auth' | 'otp' | 'forgot-email' | 'forgot-otp' | 'forgot-reset'

export interface AuthModalProps {
    isOpen: boolean
    /** none: the page has no × and Back leaves it as the browser does */
    onClose?: () => void
    initialMode?: AuthMode
    onAuthSuccess: () => void
}

export interface AuthModalAuthStepProps {
    authMode: AuthMode
    email: string
    password: string
    // a line above the form, such as "Password updated" after a reset
    notice: string | null
    errorMessage: string | null
    isAuthPending: boolean
    isGooglePending: boolean
    /** the Google window is open and has not answered yet */
    isGoogleOpening?: boolean
    isGithubPending: boolean
    onEmailChange: (value: string) => void
    onPasswordChange: (value: string) => void
    onForgotPassword: () => void
    onGoogleLogin: () => void
    onGithubLogin: () => void
    onSubmit: (event: FormEvent) => void
    onToggleAuthMode: () => void
}

export interface AuthModalOtpStepProps {
    email: string
    // what the code is for, under the logo
    title: string
    otp: string[]
    errorMessage: string | null
    /** a grey line under the boxes, such as "Code sent" after a resend */
    notice?: string | null
    isPending: boolean
    isResendPending: boolean
    onChangeOtp: (index: number, value: string) => void
    onKeyDown: (index: number, event: KeyboardEvent<HTMLInputElement>) => void
    onPaste: (event: ClipboardEvent, index?: number) => void
    onSubmit: (event: FormEvent) => void
    onResend: () => void
    onBack: () => void
    setOtpInputRef: (index: number, element: HTMLInputElement | null) => void
}

export interface AuthModalForgotEmailStepProps {
    email: string
    errorMessage: string | null
    isPending: boolean
    onEmailChange: (value: string) => void
    onSubmit: (event: FormEvent) => void
    onBack: () => void
}

export interface AuthModalResetStepProps {
    newPassword: string
    confirmPassword: string
    errorMessage: string | null
    isPending: boolean
    onNewPasswordChange: (value: string) => void
    onConfirmPasswordChange: (value: string) => void
    onSubmit: (event: FormEvent) => void
    onBack: () => void
}
