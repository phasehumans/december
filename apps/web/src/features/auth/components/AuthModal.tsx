import { motion, AnimatePresence } from 'framer-motion'
import React from 'react'

import { useAuthModalController } from '../hooks/useAuthModalController'

import { AuthModalAuthStep } from './AuthModalAuthStep'
import { AuthModalForgotEmailStep } from './AuthModalForgotEmailStep'
import { AuthModalOtpStep } from './AuthModalOtpStep'
import { AuthModalResetStep } from './AuthModalResetStep'

import type { AuthMode, AuthModalProps } from '@/features/auth/types'

import { CloseButton } from '@/shared/components/ui/CloseButton'

// Most visitors are new, so the modal opens on sign up.
const DEFAULT_MODE: AuthMode = 'signup'

export const AuthModal: React.FC<AuthModalProps> = ({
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
        isGithubPending,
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
        <AnimatePresence>
            {isOpen && (
                <motion.div
                    initial={{ opacity: 1 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    className="fixed inset-0 z-[100] bg-[#141414] flex flex-col items-center justify-center font-sans overflow-y-auto"
                >
                    <CloseButton
                        onClick={onClose}
                        title="Close"
                        className="absolute top-5 right-5 z-50 outline-none"
                    />
                    <div className="w-full flex items-center justify-center p-6 md:p-10 lg:p-12 relative bg-[#141414]">
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
                            className="w-full max-w-[340px] relative z-10"
                        >
                            {step === 'auth' && (
                                <AuthModalAuthStep
                                    authMode={authMode}
                                    email={email}
                                    password={password}
                                    notice={notice}
                                    errorMessage={errorMessage}
                                    isAuthPending={isAuthPending}
                                    isGooglePending={isGooglePending}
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
                                    title={
                                        step === 'otp' ? 'Verify your email' : 'Reset your password'
                                    }
                                    otp={otp}
                                    errorMessage={errorMessage}
                                    isPending={isOtpPending}
                                    isResendPending={isResendPending}
                                    onChangeOtp={handleOtpChange}
                                    onKeyDown={handleOtpKeyDown}
                                    onPaste={handleOtpPaste}
                                    onSubmit={handleOtpSubmit}
                                    onResend={handleResendCode}
                                    onBack={
                                        step === 'otp' ? handleBackToAuth : handleBackToForgotEmail
                                    }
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
                        </motion.div>
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    )
}
