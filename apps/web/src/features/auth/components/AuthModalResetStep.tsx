import React from 'react'

import { AuthModalBrand } from './AuthModalBrand'
import { authPrimaryButtonClass } from './authModalStyles'
import { AuthPasswordField } from './AuthPasswordField'

import type { AuthModalResetStepProps } from '@/features/auth/types'

export const AuthModalResetStep: React.FC<AuthModalResetStepProps> = ({
    newPassword,
    confirmPassword,
    errorMessage,
    isPending,
    onNewPasswordChange,
    onConfirmPasswordChange,
    onSubmit,
    onBack,
}) => (
    <div className="flex flex-col">
        <div className="flex flex-col items-center text-center mb-6">
            <AuthModalBrand />
            <h2 className="mt-3 font-sans text-[16px] font-medium text-white">
                Set a new password
            </h2>
            <p className="mt-1 font-sans text-[13px] text-[#8F8E8D]">At least 8 characters.</p>
        </div>

        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2.5">
            <AuthPasswordField
                id="reset-new-password"
                aria-label="New password"
                required
                autoFocus
                minLength={8}
                autoComplete="new-password"
                placeholder="New password"
                value={newPassword}
                onChange={(event) => onNewPasswordChange(event.target.value)}
                readOnly={isPending}
            />
            <AuthPasswordField
                id="reset-confirm-password"
                aria-label="Confirm new password"
                required
                minLength={8}
                autoComplete="new-password"
                placeholder="Confirm new password"
                value={confirmPassword}
                onChange={(event) => onConfirmPasswordChange(event.target.value)}
                readOnly={isPending}
            />

            {errorMessage && (
                <p className="font-sans text-[13px] text-[#F87171] px-1 text-center">
                    {errorMessage}
                </p>
            )}

            <button
                type="submit"
                disabled={isPending || !newPassword || !confirmPassword}
                className={`${authPrimaryButtonClass} mt-0.5`}
            >
                {isPending ? 'Saving…' : 'Update password'}
            </button>
        </form>

        <button
            type="button"
            onClick={onBack}
            disabled={isPending}
            className="mt-5 self-center font-sans text-[13px] text-[#8F8E8D] hover:text-white transition-colors cursor-pointer disabled:opacity-50"
        >
            Back
        </button>
    </div>
)
