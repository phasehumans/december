import React, { useState } from 'react'

import { BillingFreeCreditsSkeleton, ReferralRow } from './BillingSections'
import { SettingsRow, SettingsSection, outlineButtonClass } from './SettingsUi'

import { FreeCreditsModal } from '@/features/billing/components/FreeCreditsModal'
import { useFreeCreditRequest, useFreeCreditsAmount } from '@/features/billing/hooks/useBillingData'
import { formatDay } from '@/shared/lib/format'
import { cn } from '@/shared/lib/utils'

const formatDate = (iso?: string | null) => (iso ? formatDay(new Date(iso)) : '')

/**
 * Free credits (FREE_CREDITS_IN_CENTS, $5 by default) once per person, on request; an admin approves it by hand (#624 part 2). The invite
 * link sits under it, since both are ways to get credits without paying.
 */
export const FreeCreditsSection: React.FC = () => {
    const { data: request, isLoading } = useFreeCreditRequest()
    const amount = useFreeCreditsAmount()
    const [showModal, setShowModal] = useState(false)

    // E5: grey rows hold the place, so History does not move down when this loads
    if (isLoading) return <BillingFreeCreditsSkeleton amount={amount} />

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
                            'opacity-50 cursor-default hover:bg-transparent active:bg-transparent'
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
