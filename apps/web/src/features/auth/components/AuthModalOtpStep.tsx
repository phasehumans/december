import React from 'react'

import { AuthModalBrand } from './AuthModalBrand'
import { authPrimaryButtonClass, authTextLinkClass } from './authModalStyles'

import type { AuthModalOtpStepProps } from '@/features/auth/types'

import { useFocusAfterError } from '@/features/auth/hooks/useFocusAfterError'

export const AuthModalOtpStep: React.FC<AuthModalOtpStepProps> = ({
    email,
    title,
    otp,
    errorMessage,
    notice = null,
    isPending,
    isResendPending,
    onChangeOtp,
    onKeyDown,
    onPaste,
    onSubmit,
    onResend,
    onBack,
    setOtpInputRef,
}) => {
    const boxesRef = React.useRef<HTMLDivElement>(null)
    useFocusAfterError(isPending, Boolean(errorMessage), () => {
        const boxes = boxesRef.current?.querySelectorAll('input')
        boxes?.[boxes.length - 1]?.focus()
    })
    return (
        <div className="flex flex-col">
            <div className="flex flex-col items-center text-center mb-6">
                <AuthModalBrand />
                <h2 className="mt-3 font-sans text-[16px] font-medium text-white">{title}</h2>
                <p className="mt-1 font-sans text-[13px] text-[#8F8E8D] leading-relaxed">
                    Enter the code we sent to{' '}
                    <span className="text-white font-medium break-all">{email}</span>
                </p>
            </div>

            <form onSubmit={onSubmit} className="flex flex-col gap-3">
                <div ref={boxesRef} className="flex gap-2 justify-center">
                    {otp.map((digit, index) => (
                        <input
                            key={index}
                            ref={(element) => setOtpInputRef(index, element)}
                            type="text"
                            inputMode="numeric"
                            autoComplete={index === 0 ? 'one-time-code' : 'off'}
                            aria-label={`Digit ${index + 1}`}
                            maxLength={1}
                            value={digit}
                            onChange={(event) => onChangeOtp(index, event.target.value)}
                            onKeyDown={(event) => onKeyDown(index, event)}
                            onPaste={(event) => onPaste(event, index)}
                            // read-only, not off, while the check runs: the cursor stays (U2)
                            readOnly={isPending}
                            autoFocus={index === 0}
                            className="w-10 h-11 text-center font-mono text-lg font-medium bg-[#141414] border border-[#2A2A2A] rounded-md text-white caret-white outline-none focus:border-[#5A5A5A] transition-colors"
                        />
                    ))}
                </div>

                {notice && !errorMessage && (
                    <p
                        role="status"
                        className="font-sans text-[13px] text-[#8F8E8D] px-1 text-center"
                    >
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
                    disabled={otp.some((digit) => !digit) || isPending}
                    className={`${authPrimaryButtonClass} mt-1`}
                >
                    {isPending ? 'Verifying…' : 'Continue'}
                </button>
            </form>

            <div className="mt-5 flex flex-col items-center gap-2 font-sans text-[13px] text-[#8F8E8D]">
                <span>
                    Didn't get it?{' '}
                    <button
                        type="button"
                        onClick={onResend}
                        disabled={isPending || isResendPending}
                        className={authTextLinkClass}
                    >
                        {isResendPending ? 'Sending…' : 'Resend code'}
                    </button>
                </span>
                <button
                    type="button"
                    onClick={onBack}
                    disabled={isPending}
                    className="hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                >
                    Use a different email
                </button>
            </div>
        </div>
    )
}
