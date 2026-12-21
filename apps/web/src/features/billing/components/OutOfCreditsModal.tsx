import React from 'react'
import { useNavigate } from 'react-router-dom'

import outCreditsWebp from '../../../../assets/outcredits.webp'

import { FreeCreditsModal } from '@/features/billing/components/FreeCreditsModal'
import { useFreeCreditRequest, useFreeCreditsAmount } from '@/features/billing/hooks/useBillingData'
import { moveToOwnKey } from '@/features/billing/lib/ownKey'
import { useByokList } from '@/features/profile/hooks/useByokData'
import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { Modal } from '@/shared/components/ui/Modal'
import { cn } from '@/shared/lib/utils'

// Preload the out-of-credits banner in the browser so it is warm in cache and renders instantly
if (typeof window !== 'undefined') {
    const preloader = new Image()
    preloader.src = outCreditsWebp
}

const secondaryButtonClass =
    'rounded-[8px] bg-[#232323] px-2.5 py-1 text-[12px] font-medium text-[#D6D5D4] hover:bg-[#2A2A2A] hover:text-white transition-colors cursor-pointer'

interface OutOfCreditsModalProps {
    isOpen: boolean
    onClose: () => void
    /** the back button or back swipe closed the card. default: onClose */
    onBackPress?: () => void
    title?: string
    description?: string
    bannerImage?: string
}

/**
 * Shows when a prompt on December credits cannot run at $0 (M1-C): Add credits, Use your own
 * key (own-key runs do not need credits), and Request $5 free for a user who never asked.
 * Closing it only closes it (M2-A): the page behind stays.
 */
export const OutOfCreditsModal: React.FC<OutOfCreditsModalProps> = ({
    isOpen,
    onClose,
    onBackPress,
    title = 'Out of credits',
    description = 'Add credits or use your own key.',
    bannerImage,
}) => {
    const navigate = useNavigate()
    const [showFreeCredits, setShowFreeCredits] = React.useState(false)
    const { data: freeRequest, isSuccess: freeRequestLoaded } = useFreeCreditRequest(isOpen)
    const freeAmount = useFreeCreditsAmount()
    const { data: byok } = useByokList(isOpen)

    // a request once made (sent, approved or declined) is not offered again
    const canRequestFree = freeRequestLoaded && !freeRequest

    const useOwnKey = () => {
        onClose()
        moveToOwnKey(byok?.credentials ?? [])
    }

    return (
        <>
            {isOpen && (
                <Modal
                    isOpen={isOpen}
                    onClose={onClose}
                    onBackPress={onBackPress}
                    title={title}
                    description={description}
                    variant="premium"
                    sheetOnPhone
                    showLogo={false}
                    banner={
                        <div className="w-full h-[180px] relative overflow-hidden bg-[#151515]">
                            <img
                                src={bannerImage || outCreditsWebp}
                                alt={title}
                                loading="eager"
                                {...({ fetchpriority: 'high' } as any)}
                                decoding="sync"
                                className="w-full h-full object-cover object-center absolute inset-0"
                            />
                        </div>
                    }
                >
                    <div className="flex flex-col gap-2 mt-5">
                        <button
                            type="button"
                            onClick={() => {
                                onClose()
                                navigate('/settings/billing')
                            }}
                            className={cn(
                                primaryButtonClass,
                                'w-full h-9 text-[13px] flex items-center justify-center outline-none'
                            )}
                        >
                            Add credits
                        </button>
                        <button
                            type="button"
                            onClick={useOwnKey}
                            className={cn(
                                secondaryButtonClass,
                                'w-full h-9 text-[13px] flex items-center justify-center outline-none'
                            )}
                        >
                            Use your own key
                        </button>
                        {canRequestFree && (
                            <button
                                type="button"
                                onClick={() => {
                                    onClose()
                                    setShowFreeCredits(true)
                                }}
                                className="mt-1 self-center text-[12px] font-medium text-[#919191] hover:text-[#D6D5D4] transition-colors cursor-pointer outline-none"
                            >
                                Request {freeAmount} free
                            </button>
                        )}
                    </div>
                </Modal>
            )}
            {showFreeCredits && <FreeCreditsModal onClose={() => setShowFreeCredits(false)} />}
        </>
    )
}
