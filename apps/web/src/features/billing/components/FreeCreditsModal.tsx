import React, { useState } from 'react'

import {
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

/** the free credits request form: Billing's Free credits row and the out of credits card open it */
export const FreeCreditsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const requestCredits = useRequestFreeCredits()
    const amount = useFreeCreditsAmount()
    const [buildPlan, setBuildPlan] = useState('')
    const [error, setError] = useState<string | null>(null)

    const canSend = buildPlan.trim().length >= 3

    const handleSend = async () => {
        setError(null)
        try {
            await requestCredits.mutateAsync({ buildPlan: buildPlan.trim() })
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
                <FormError>{error}</FormError>

                <ModalActions
                    onCancel={onClose}
                    submitLabel="Send request"
                    submitDisabled={!canSend}
                    isPending={requestCredits.isPending}
                />

                {/* after Send, so it never reads as a step to get the credits: GitHub does not
                    allow stars in exchange for credits */}
                <p className="text-center text-[13px] leading-[18px] text-[#919191]">
                    Like December?{' '}
                    <a
                        href="https://github.com/phasehumans/december"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#D6D5D4] underline underline-offset-2 hover:text-white transition-colors"
                    >
                        Star it on GitHub
                    </a>
                </p>
            </form>
        </Modal>
    )
}
