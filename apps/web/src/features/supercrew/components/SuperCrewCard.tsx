import { Check } from 'lucide-react'
import React from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'

import { useSuperCrewWaitlist } from '../hooks/useSuperCrewWaitlist'
import { SUPER_CREW_LINE } from '../lib/copy'
import { openSuperCrew } from '../lib/open'

import { JoinWaitlistButton } from './WaitlistParts'

import { useAppStore } from '@/app/store'
import { useCornerCardHeight } from '@/features/announcements/hooks/useCornerCardHeight'
import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { CloseButton } from '@/shared/components/ui/CloseButton'
import { Icons } from '@/shared/components/ui/Icons'
import { useBackToClose } from '@/shared/lib/useBackToClose'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// the office engine is the biggest part of Super Crew: it loads when the card first shows
const OfficeCanvas = React.lazy(() =>
    import('./OfficeCanvas').then((m) => ({ default: m.OfficeCanvas }))
)

// fade the office into the card instead of framing it
const FADE_MASK = 'radial-gradient(125% 105% at 50% 38%, #000 58%, transparent 99%)'

// opened from the sidebar, or once by itself as announcement 1 (AnnouncementHost decides when)
export const SuperCrewCard: React.FC = () => {
    const isOpen = useAppStore((s) => s.isSuperCrewOpen)
    const setIsOpen = useAppStore((s) => s.setIsSuperCrewOpen)
    const isAuthenticated = useAppStore((s) => s.isAuthenticated)
    const setShowAuthModal = useAppStore((s) => s.setShowAuthModal)
    const { state, markSeen } = useSuperCrewWaitlist(isAuthenticated)
    const navigate = useNavigate()

    // on a computer the card sits in the bottom right: the inbox toast goes above it
    const isPhone = useIsPhone()
    const cardRef = React.useRef<HTMLDivElement>(null)
    useCornerCardHeight(cardRef, isOpen && !isPhone)

    // back button and back swipe close the card instead of leaving the page
    const close = React.useCallback(() => setIsOpen(false), [setIsOpen])
    useBackToClose({ isOpen, onClose: close })

    // any open (auto or from the sidebar) counts as seen, so the popup never comes back
    const { mutate: markSeenMutate } = markSeen
    const seenSentRef = React.useRef(false)
    const needsSeen = isOpen && !!state && !state.popupSeen
    React.useEffect(() => {
        if (!needsSeen || seenSentRef.current) return
        seenSentRef.current = true
        markSeenMutate()
    }, [needsSeen, markSeenMutate])

    React.useEffect(() => {
        if (!isOpen) return
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setIsOpen(false)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [isOpen, setIsOpen])

    if (!isOpen || typeof document === 'undefined') return null

    const joined = !!state?.joined
    let button: React.ReactNode
    if (!isAuthenticated) {
        button = (
            <button
                type="button"
                onClick={() => {
                    setIsOpen(false)
                    setShowAuthModal(true)
                }}
                className={cn(primaryButtonClass, 'w-full h-[28px] text-[12.5px] outline-none')}
            >
                Sign in to get notified
            </button>
        )
    } else if (joined) {
        button = (
            <div className="w-full h-[28px] rounded-[8px] bg-[#252525] text-[#D6D5D4] text-[12.5px] font-medium flex items-center justify-center gap-1.5 select-none">
                <Check className="w-3.5 h-3.5 text-[#87B2F4]" strokeWidth={2.5} />
                You&apos;re on the list
            </div>
        )
    } else {
        // E2-A: the card leads to Super Crew, where the intro ends on Join waitlist
        button = (
            <button
                type="button"
                onClick={() => {
                    // phones: the Super Crew sheet (R1-A); desktop: the modal
                    openSuperCrew()
                }}
                className={cn(primaryButtonClass, 'w-full h-[28px] text-[12.5px] outline-none')}
            >
                Take a look
            </button>
        )
    }

    return createPortal(
        <>
            <div
                className="md:hidden fixed inset-0 z-[150] bg-black/55"
                onClick={() => setIsOpen(false)}
            />
            <div
                ref={cardRef}
                role="dialog"
                aria-label="Super Crew"
                className="fixed z-[160] inset-x-0 bottom-0 rounded-t-[18px] md:inset-x-auto md:bottom-4 md:right-4 md:w-[286px] md:rounded-2xl bg-[#1E1E1E] border border-[#2A2928] shadow-lg shadow-black/40 overflow-hidden flex flex-col font-sans animate-sheet-in md:animate-popover-in"
            >
                <React.Suspense
                    fallback={<div className="w-full aspect-[9/5] md:aspect-auto md:h-[158px]" />}
                >
                    <OfficeCanvas
                        scale={1.5}
                        className="w-full aspect-[9/5] md:aspect-auto md:h-[158px]"
                        style={{ WebkitMaskImage: FADE_MASK, maskImage: FADE_MASK }}
                    />
                </React.Suspense>
                <div className="flex flex-col gap-[7px] px-2.5 pt-2 pb-[max(12px,env(safe-area-inset-bottom))] md:pb-2.5">
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-[7px] min-w-0">
                            <Icons.CrewDots className="w-3.5 h-3.5 text-[#D6D5D4] shrink-0" />
                            <span className="text-[12.5px] font-medium text-[#EDEDED] truncate">
                                Super Crew
                            </span>
                        </div>
                        {/* W-C: one tap joins; once joined the button below says so */}
                        {isAuthenticated && !joined && (
                            <JoinWaitlistButton testId="supercrew-card" className="-my-[3px]" />
                        )}
                        <CloseButton
                            onClick={() => setIsOpen(false)}
                            className="-my-[3px] -mr-1 outline-none"
                        />
                    </div>
                    <p className="text-[12px] leading-[1.45] text-[#8F8E8D]">{SUPER_CREW_LINE}</p>
                    {button}
                </div>
            </div>
        </>,
        document.body
    )
}
