import { useMutation, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import { SettingsRow, SettingsSection, outlineButtonClass } from './SettingsUi'

import {
    FormError,
    ModalActions,
    inputClass,
} from '@/features/connections/components/ConnectionsUi'
import { profileAPI } from '@/features/profile/api/profile'
import { Modal } from '@/shared/components/ui/Modal'

const errorMessage = (error: unknown) =>
    error instanceof Error && error.message ? error.message : 'Could not save the password'

/**
 * Password, a section of the Account page: log in with email and password. An account made
 * with GitHub or Google sets its first password here without a current one. Saving signs out
 * every other device.
 */
export const AccountPasswordSection: React.FC<{ hasPassword: boolean }> = ({ hasPassword }) => {
    const queryClient = useQueryClient()
    const [isOpen, setIsOpen] = React.useState(false)
    const [currentPassword, setCurrentPassword] = React.useState('')
    const [newPassword, setNewPassword] = React.useState('')
    const [confirmPassword, setConfirmPassword] = React.useState('')
    const [mismatch, setMismatch] = React.useState(false)

    const save = useMutation({
        mutationFn: profileAPI.changePassword,
        onSuccess: () => {
            setIsOpen(false)
            void queryClient.invalidateQueries({ queryKey: ['profile'] })
            // the other devices were signed out
            void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] })
        },
    })

    const open = () => {
        setCurrentPassword('')
        setNewPassword('')
        setConfirmPassword('')
        setMismatch(false)
        save.reset()
        setIsOpen(true)
    }

    const handleSubmit = (event: React.FormEvent) => {
        event.preventDefault()
        // the modal is portaled, so stop the submit reaching a form behind it
        event.stopPropagation()
        if (newPassword !== confirmPassword) {
            setMismatch(true)
            return
        }
        setMismatch(false)
        save.mutate({
            ...(hasPassword ? { currentPassword } : {}),
            newPassword,
        })
    }

    const canSubmit =
        newPassword.length >= 8 &&
        confirmPassword.length > 0 &&
        (!hasPassword || currentPassword.length > 0)

    return (
        <>
            <SettingsSection title="Password" description="Log in with your email and a password.">
                <SettingsRow
                    label="Password"
                    hint={save.isSuccess ? 'Saved. Other devices were signed out.' : undefined}
                >
                    <button type="button" onClick={open} className={outlineButtonClass}>
                        {hasPassword ? 'Change' : 'Set password'}
                    </button>
                </SettingsRow>
            </SettingsSection>

            <Modal
                isOpen={isOpen}
                onClose={() => setIsOpen(false)}
                title={hasPassword ? 'Change password' : 'Set a password'}
                description="Other devices are signed out when you save."
                variant="premium"
                showLogo={false}
                sheetOnPhone
            >
                <form onSubmit={handleSubmit} className="flex flex-col gap-3">
                    {hasPassword && (
                        <input
                            type="password"
                            autoFocus
                            aria-label="Current password"
                            autoComplete="current-password"
                            placeholder="Current password"
                            value={currentPassword}
                            onChange={(event) => setCurrentPassword(event.target.value)}
                            className={inputClass}
                            disabled={save.isPending}
                        />
                    )}
                    <input
                        type="password"
                        autoFocus={!hasPassword}
                        aria-label="New password"
                        autoComplete="new-password"
                        placeholder="New password (8 or more characters)"
                        value={newPassword}
                        onChange={(event) => setNewPassword(event.target.value)}
                        className={inputClass}
                        disabled={save.isPending}
                    />
                    <input
                        type="password"
                        aria-label="Confirm new password"
                        autoComplete="new-password"
                        placeholder="Confirm new password"
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                        className={inputClass}
                        disabled={save.isPending}
                    />
                    <FormError>
                        {mismatch
                            ? 'Passwords do not match.'
                            : save.isError
                              ? errorMessage(save.error)
                              : null}
                    </FormError>
                    <ModalActions
                        onCancel={() => setIsOpen(false)}
                        submitLabel="Save"
                        submitDisabled={!canSubmit}
                        isPending={save.isPending}
                    />
                </form>
            </Modal>
        </>
    )
}
