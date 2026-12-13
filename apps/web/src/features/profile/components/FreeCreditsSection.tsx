import React, { useState } from 'react'

import { ReferralRow } from './BillingSections'
import { SettingsRow, SettingsSection, outlineButtonClass } from './SettingsUi'

import {
    useFreeCreditRequest,
    useFreeCreditsAmount,
    useRequestFreeCredits,
} from '@/features/billing/hooks/useBillingData'
import {
    FormError,
    ModalActions,
    fieldLabelClass,
    inputClass,
} from '@/features/connections/components/ConnectionsUi'
import { Modal } from '@/shared/components/ui/Modal'
import { cn } from '@/shared/lib/utils'

const formatDate = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''

const FreeCreditsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const requestCredits = useRequestFreeCredits()
    const amount = useFreeCreditsAmount()
    const [buildPlan, setBuildPlan] = useState('')
    const [heardFrom, setHeardFrom] = useState('')
    const [error, setError] = useState<string | null>(null)

    const canSend = buildPlan.trim().length >= 3 && heardFrom.trim().length > 0

    const handleSend = async () => {
        setError(null)
        try {
            await requestCredits.mutateAsync({
                buildPlan: buildPlan.trim(),
                heardFrom: heardFrom.trim(),
            })
            onClose()
        } catch (err: any) {
            setError(err?.message || 'The request did not go through. Try again.')
        }
    }

    return (
        <Modal
            isOpen={true}
            onClose={onClose}
            title={`Request ${amount} in credits`}
            description="One time for each person."
            variant="premium"
            showLogo={false}
            sheetOnPhone
        >
            <form
                onSubmit={(e) => {
                    e.preventDefault()
                    // the modal is portaled, so stop the submit reaching a form behind it
                    e.stopPropagation()
                    if (canSend && !requestCredits.isPending) void handleSend()
                }}
                className="flex flex-col gap-4"
            >
                <label className="flex flex-col gap-1.5">
                    <span className={fieldLabelClass}>What will you build?</span>
                    <textarea
                        autoFocus
                        aria-label="What will you build?"
                        value={buildPlan}
                        maxLength={1000}
                        rows={2}
                        onChange={(e) => setBuildPlan(e.target.value)}
                        className={cn(inputClass, 'resize-none')}
                    />
                </label>
                <label className="flex flex-col gap-1.5">
                    <span className={fieldLabelClass}>Where did you hear about us?</span>
                    <input
                        type="text"
                        aria-label="Where did you hear about us?"
                        value={heardFrom}
                        maxLength={200}
                        onChange={(e) => setHeardFrom(e.target.value)}
                        className={inputClass}
                    />
                </label>
                <FormError>{error}</FormError>

                <ModalActions
                    onCancel={onClose}
                    submitLabel="Send request"
                    submitDisabled={!canSend}
                    isPending={requestCredits.isPending}
                />
            </form>
        </Modal>
    )
}

/**
 * Free credits (FREE_CREDITS_IN_CENTS, $5 by default) once per person, on request; an admin approves it by hand (#624 part 2). The invite
 * link sits under it, since both are ways to get credits without paying.
 */
export const FreeCreditsSection: React.FC = () => {
    const { data: request, isLoading } = useFreeCreditRequest()
    const amount = useFreeCreditsAmount()
    const [showModal, setShowModal] = useState(false)

    if (isLoading) return null

    const status = request?.status
    const label =
        status === 'APPROVED'
            ? `Added on ${formatDate(request?.reviewedAt)}`
            : status === 'REJECTED'
              ? request?.rejectReason
                  ? `Declined: ${request.rejectReason}`
                  : 'Declined'
              : `${amount} in credits, once`

    return (
        <SettingsSection title="Free credits" description="Credits to try December, and to share.">
            <SettingsRow label={label}>
                {!status && (
                    <button
                        type="button"
                        onClick={() => setShowModal(true)}
                        className={outlineButtonClass}
                    >
                        Request {amount}
                    </button>
                )}
                {/* a sent request keeps its button in place, grey, until an admin answers (BL1) */}
                {status === 'PENDING' && (
                    <button
                        type="button"
                        disabled
                        className={cn(
                            outlineButtonClass,
                            'opacity-50 cursor-default hover:bg-transparent'
                        )}
                    >
                        Requested
                    </button>
                )}
            </SettingsRow>
            <ReferralRow />
            {showModal && <FreeCreditsModal onClose={() => setShowModal(false)} />}
        </SettingsSection>
    )
}
