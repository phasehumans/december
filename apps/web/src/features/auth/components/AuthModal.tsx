import { GoogleOAuthProvider } from '@react-oauth/google'
import React from 'react'

import { useAuthModalController } from '../hooks/useAuthModalController'

import { AuthModalAuthStep } from './AuthModalAuthStep'
import { AuthModalForgotEmailStep } from './AuthModalForgotEmailStep'
import { AuthModalOtpStep } from './AuthModalOtpStep'
import { AuthModalResetStep } from './AuthModalResetStep'

import type { AuthMode, AuthModalProps } from '@/features/auth/types'

import { CloseButton } from '@/shared/components/ui/CloseButton'
import { getGoogleClientId } from '@/shared/config/env'

// Most visitors are new, so the modal opens on sign up.
const DEFAULT_MODE: AuthMode = 'signup'

// the modal mounts only while it is open, so the Google sign-in script (which the provider adds
// to the page) loads only for people who are signing in, not on every visit
export const AuthModal: React.FC<AuthModalProps> = (props) => {
    if (!props.isOpen) return null
    return (
        <GoogleOAuthProvider clientId={getGoogleClientId()}>
            <AuthModalContent {...props} />
        </GoogleOAuthProvider>
    )
}

const AuthModalContent: React.FC<AuthModalProps> = ({
    isOpen,
    onClose,
    initialMode = DEFAULT_MODE,
    onAuthSuccess,
}) => {
    const {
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
        googleLogin,
        githubLogin,
        isAuthPending,
        isGooglePending,
        isGoogleOpening,
        isGithubPending,
        otpNotice,
        isOtpPending,
        isResendPending,
        isForgotEmailPending,
        isResetPending,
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
    } = useAuthModalController({
        isOpen,
        initialMode,
        onAuthSuccess,
        onClose,
    })

    return (
        <div className="fixed inset-0 z-[100] bg-[#141414] flex flex-col items-center justify-center font-sans overflow-y-auto">
            {onClose && (
                <CloseButton
                    onClick={onClose}
                    title="Close"
                    className="absolute top-5 right-5 z-50 outline-none"
                />
            )}
            <div className="w-full flex items-center justify-center p-6 md:p-10 lg:p-12 relative bg-[#141414]">
                {/* U5: each step fades in, as the steps of onboarding do */}
                <div key={step} className="w-full max-w-[340px] relative z-10 animate-fade-in">
                    {step === 'auth' && (
                        <AuthModalAuthStep
                            authMode={authMode}
                            email={email}
                            password={password}
                            notice={notice}
                            errorMessage={errorMessage}
                            isAuthPending={isAuthPending}
                            isGooglePending={isGooglePending}
                            isGoogleOpening={isGoogleOpening}
                            isGithubPending={isGithubPending}
                            onEmailChange={setEmail}
                            onPasswordChange={setPassword}
                            onForgotPassword={handleForgotPassword}
                            onGoogleLogin={googleLogin}
                            onGithubLogin={githubLogin}
                            onSubmit={handleAuthSubmit}
                            onToggleAuthMode={handleToggleAuthMode}
                        />
                    )}
                    {(step === 'otp' || step === 'forgot-otp') && (
                        <AuthModalOtpStep
                            email={email}
                            title={step === 'otp' ? 'Verify your email' : 'Reset your password'}
                            otp={otp}
                            errorMessage={errorMessage}
                            notice={otpNotice}
                            isPending={isOtpPending}
                            isResendPending={isResendPending}
                            onChangeOtp={handleOtpChange}
                            onKeyDown={handleOtpKeyDown}
                            onPaste={handleOtpPaste}
                            onSubmit={handleOtpSubmit}
                            onResend={handleResendCode}
                            onBack={step === 'otp' ? handleBackToAuth : handleBackToForgotEmail}
                            setOtpInputRef={setOtpInputRef}
                        />
                    )}
                    {step === 'forgot-email' && (
                        <AuthModalForgotEmailStep
                            email={email}
                            errorMessage={errorMessage}
                            isPending={isForgotEmailPending}
                            onEmailChange={setEmail}
                            onSubmit={handleForgotEmailSubmit}
                            onBack={handleBackToAuth}
                        />
                    )}
                    {step === 'forgot-reset' && (
                        <AuthModalResetStep
                            newPassword={newPassword}
                            confirmPassword={confirmPassword}
                            errorMessage={errorMessage}
                            isPending={isResetPending}
                            onNewPasswordChange={setNewPassword}
                            onConfirmPasswordChange={setConfirmPassword}
                            onSubmit={handleResetSubmit}
                            onBack={handleBackToForgotEmail}
                        />
                    )}
                </div>
            </div>
        </div>
    )
}
