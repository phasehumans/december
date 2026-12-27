import React from 'react'

import { useAuthMutations } from './useAuthMutations'

import type { AuthMode, AuthStep } from '@/features/auth/types'

import { useBackToClose } from '@/shared/lib/useBackToClose'

// the forms turn off the browser's own checks (its white bubble does not fit the dark
// page), so these give the same answers in our red line. the server checks again.
const MIN_PASSWORD_LENGTH = 8
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const INVALID_EMAIL = 'Enter a valid email address.'
const SHORT_PASSWORD = `Password needs at least ${MIN_PASSWORD_LENGTH} characters.`

interface UseAuthModalControllerArgs {
    isOpen: boolean
    initialMode: AuthMode
    onAuthSuccess: () => void
    onClose?: () => void
}

export const useAuthModalController = ({
    isOpen,
    initialMode,
    onAuthSuccess,
    onClose,
}: UseAuthModalControllerArgs) => {
    const [authMode, setAuthMode] = React.useState<AuthMode>(initialMode)
    const [step, setStep] = React.useState<AuthStep>('auth')
    const [email, setEmail] = React.useState('')
    const [password, setPassword] = React.useState('')
    const [newPassword, setNewPassword] = React.useState('')
    const [confirmPassword, setConfirmPassword] = React.useState('')
    const [otp, setOtp] = React.useState(['', '', '', '', '', ''])
    const [errorMessage, setErrorMessage] = React.useState<string | null>(null)
    const [notice, setNotice] = React.useState<string | null>(null)
    const inputRefs = React.useRef<(HTMLInputElement | null)[]>([])
    // back button and back swipe close the modal instead of leaving the page
    const closeModal = React.useCallback(() => onClose?.(), [onClose])
    useBackToClose({ isOpen: isOpen && Boolean(onClose), onClose: closeModal })

    // U1: Escape closes the page, as the × does (a page with no × has nowhere to go)
    React.useEffect(() => {
        if (!isOpen || !onClose) return
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !event.defaultPrevented) onClose()
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
    }, [isOpen, onClose])

    // U4: "Code sent" under the boxes after a resend
    const [otpNotice, setOtpNotice] = React.useState<string | null>(null)
    const isResendRef = React.useRef(false)

    React.useEffect(() => {
        if (isOpen) {
            setAuthMode(initialMode)
            setStep('auth')
            setEmail('')
            setPassword('')
            setNewPassword('')
            setConfirmPassword('')
            setErrorMessage(null)
            setNotice(null)
            setOtpNotice(null)
            setOtp(['', '', '', '', '', ''])
        }
    }, [isOpen, initialMode])

    const clearOtp = () => setOtp(['', '', '', '', '', ''])
    const afterCodeSent = () => {
        clearOtp()
        if (isResendRef.current) {
            isResendRef.current = false
            setOtpNotice('Code sent')
            inputRefs.current[0]?.focus()
        }
    }

    const {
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
    } = useAuthMutations({
        onCodeSent: () => {
            afterCodeSent()
            setStep('otp')
        },
        onExistingAccount: () => {
            isResendRef.current = false
            setAuthMode('login')
            setStep('auth')
        },
        onAuthSuccess,
        onResetCodeSent: () => {
            afterCodeSent()
            setStep('forgot-otp')
        },
        onResetCodeChecked: () => {
            setNewPassword('')
            setConfirmPassword('')
            setStep('forgot-reset')
        },
        onPasswordReset: () => {
            // every sign-in ended: sign in again with the new password
            setPassword('')
            setAuthMode('login')
            setNotice('Password updated. Sign in with your new password.')
            setStep('auth')
        },
        setErrorMessage,
    })

    const handleAuthSubmit = (event: React.FormEvent) => {
        event.preventDefault()
        setNotice(null)
        if (!EMAIL_PATTERN.test(email.trim())) {
            setErrorMessage(INVALID_EMAIL)
            return
        }
        if (authMode === 'signup' && password.length < MIN_PASSWORD_LENGTH) {
            setErrorMessage(SHORT_PASSWORD)
            return
        }
        setErrorMessage(null)
        if (authMode === 'signup') {
            signupMutation.mutate({ email, password })
        } else {
            loginMutation.mutate({ email, password })
        }
    }

    // the sign-up code and the reset code each send again the way they were first sent
    const handleResendCode = () => {
        setErrorMessage(null)
        setOtpNotice(null)
        isResendRef.current = true
        if (step === 'forgot-otp') {
            resetRequestMutation.mutate({ email })
        } else {
            signupMutation.mutate({ email, password })
        }
    }

    const handleForgotPassword = () => {
        setErrorMessage(null)
        setNotice(null)
        setStep('forgot-email')
    }

    const handleForgotEmailSubmit = (event: React.FormEvent) => {
        event.preventDefault()
        if (!EMAIL_PATTERN.test(email.trim())) {
            setErrorMessage(INVALID_EMAIL)
            return
        }
        setErrorMessage(null)
        resetRequestMutation.mutate({ email })
    }

    const handleResetSubmit = (event: React.FormEvent) => {
        event.preventDefault()
        if (newPassword.length < MIN_PASSWORD_LENGTH) {
            setErrorMessage(SHORT_PASSWORD)
            return
        }
        if (newPassword !== confirmPassword) {
            setErrorMessage('Passwords do not match.')
            return
        }
        setErrorMessage(null)
        resetPasswordMutation.mutate({ email, otp: otp.join(''), newPassword })
    }

    const isOtpBusy = () => verifySignupMutation.isPending || resetVerifyMutation.isPending

    const sendCode = (code: string) => {
        if (isOtpBusy()) return
        setErrorMessage(null)
        setOtpNotice(null)
        if (step === 'forgot-otp') {
            resetVerifyMutation.mutate({ email, otp: code })
        } else {
            verifySignupMutation.mutate({ email, otp: code })
        }
    }

    // U3: digits only. a space or a letter is dropped, it does not fill the box
    const handleOtpChange = (index: number, value: string) => {
        const digits = value.replace(/\D/g, '')
        if (value && !digits) {
            return
        }

        const nextOtp = [...otp]
        nextOtp[index] = digits.substring(digits.length - 1)
        setOtp(nextOtp)

        if (digits && index < 5) {
            inputRefs.current[index + 1]?.focus()
        }
        // U4: the last digit sends the code
        if (digits && nextOtp.every(Boolean)) {
            sendCode(nextOtp.join(''))
        }
    }

    const handleOtpKeyDown = (index: number, event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Backspace' && !otp[index] && index > 0) {
            inputRefs.current[index - 1]?.focus()
        }
    }

    // U3: paste works in any box. the digits of the text are used ("123 456" and "123-456"
    // give 123456): a whole code fills all six boxes, a part fills from the box it went in
    const handleOtpPaste = (event: React.ClipboardEvent, index = 0) => {
        event.preventDefault()
        const digits = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6)
        if (!digits) return

        const start = digits.length === 6 ? 0 : index
        const nextOtp = [...otp]
        digits.split('').forEach((char, offset) => {
            if (start + offset < 6) {
                nextOtp[start + offset] = char
            }
        })
        setOtp(nextOtp)
        inputRefs.current[Math.min(start + digits.length, 5)]?.focus()
        if (nextOtp.every(Boolean)) {
            sendCode(nextOtp.join(''))
        }
    }

    const handleOtpSubmit = (event: React.FormEvent) => {
        event.preventDefault()
        if (otp.some((digit) => !digit)) return
        sendCode(otp.join(''))
    }

    const handleToggleAuthMode = () => {
        setErrorMessage(null)
        setNotice(null)
        setAuthMode((prevMode) => (prevMode === 'login' ? 'signup' : 'login'))
    }

    const handleBackToAuth = () => {
        setErrorMessage(null)
        setStep('auth')
    }

    // from the reset code or the new password, back to the email of the forgot form
    const handleBackToForgotEmail = () => {
        setErrorMessage(null)
        setStep('forgot-email')
    }

    const setOtpInputRef = (index: number, element: HTMLInputElement | null) => {
        inputRefs.current[index] = element
    }

    return {
        authMode,
        step,
        email,
        setEmail,
        password,
        setPassword,
        newPassword,
        setNewPassword,
        confirmPassword,
        setConfirmPassword,
        otp,
        errorMessage,
        notice,
        otpNotice,
        googleLogin,
        githubLogin,
        isAuthPending,
        isGooglePending: googleMutation.isPending,
        isGoogleOpening,
        isGithubPending: githubMutation.isPending,
        isOtpPending: verifySignupMutation.isPending || resetVerifyMutation.isPending,
        isResendPending: signupMutation.isPending || resetRequestMutation.isPending,
        isForgotEmailPending: resetRequestMutation.isPending,
        isResetPending: resetPasswordMutation.isPending,
        handleAuthSubmit,
        handleForgotPassword,
        handleForgotEmailSubmit,
        handleResetSubmit,
        handleBackToForgotEmail,
        handleResendCode,
        handleOtpChange,
        handleOtpKeyDown,
        handleOtpPaste,
        handleOtpSubmit,
        handleToggleAuthMode,
        handleBackToAuth,
        setOtpInputRef,
    }
}
