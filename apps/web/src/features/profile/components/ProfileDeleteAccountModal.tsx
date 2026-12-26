import React, { useState, useEffect } from 'react'

import {
    FormError,
    ModalActions,
    inputClass,
} from '@/features/connections/components/ConnectionsUi'
import { Modal } from '@/shared/components/ui/Modal'

interface ProfileDeleteAccountModalProps {
    isOpen: boolean
    isPending?: boolean
    onClose: () => void
    onConfirm: () => void
    // the same type-delete-to-confirm modal serves "delete all sessions" (#636)
    title?: string
    description?: string
    submitLabel?: string
    /** E4: why it failed. the grey warning line stays; this goes above the buttons */
    errorMessage?: string
}

export const ProfileDeleteAccountModal: React.FC<ProfileDeleteAccountModalProps> = ({
    isOpen,
    isPending,
    onClose,
    onConfirm,
    title = 'Delete account',
    description = 'Your account and its data are deleted after 90 days. You cannot undo this.',
    submitLabel = 'Delete account',
    errorMessage,
}) => {
    const [confirmText, setConfirmText] = useState('')
    const isConfirmEnabled = confirmText === 'delete'

    useEffect(() => {
        if (!isOpen) {
            setConfirmText('')
        }
    }, [isOpen])

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault()
        // the modal is portaled, so stop the submit reaching a form behind it
        e.stopPropagation()
        if (isConfirmEnabled && !isPending) {
            onConfirm()
        }
    }

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={title}
            description={description}
            variant="premium"
            showLogo={false}
            sheetOnPhone
        >
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                <input
                    id="delete-confirm-input"
                    type="text"
                    autoFocus
                    aria-label="Type delete to confirm"
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    className={inputClass}
                    placeholder="Type delete to confirm"
                    disabled={isPending}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                />
                <FormError>{errorMessage}</FormError>
                <ModalActions
                    onCancel={onClose}
                    submitLabel={submitLabel}
                    submitDisabled={!isConfirmEnabled}
                    isPending={isPending}
                    danger
                />
            </form>
        </Modal>
    )
}
