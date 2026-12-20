import React from 'react'
import { createPortal } from 'react-dom'

import { useSuperCrewIntro } from '../hooks/useSuperCrewIntro'

import { SuperCrewDesktopCard } from './SuperCrewPage'

import { useAppStore } from '@/app/store'
import { useBackToClose } from '@/shared/lib/useBackToClose'
import { useIsPhone } from '@/shared/lib/useIsPhone'

// desktop: Super Crew opens over the page you are on, not as a page of its own. the sidebar row,
// the corner card, the Home card, search and G then C all open it (openSuperCrew). Esc, the back
// button, the X and a click outside close it. phones use the menu sheet's Super Crew level.

export const SuperCrewModal: React.FC = () => {
    const isOpen = useAppStore((s) => s.isSuperCrewModalOpen)
    const setIsOpen = useAppStore((s) => s.setIsSuperCrewModalOpen)
    const isPhone = useIsPhone()
    const shown = isOpen && !isPhone
    // the steps start again on the next open
    const intro = useSuperCrewIntro(shown)
    const close = React.useCallback(() => setIsOpen(false), [setIsOpen])
    const dialogRef = React.useRef<HTMLDivElement | null>(null)

    useBackToClose({ isOpen: shown, onClose: close })

    // a phone-width window shows the sheet instead: the modal is closed then
    React.useEffect(() => {
        if (isOpen && isPhone) setIsOpen(false)
    }, [isOpen, isPhone, setIsOpen])

    // Esc closes; a menu or field inside that used Esc first keeps it open
    React.useEffect(() => {
        if (!shown) return
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
            event.preventDefault()
            close()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [shown, close])

    // the focus goes into the modal, and back where it was on close
    React.useEffect(() => {
        if (!shown) return
        const before = document.activeElement as HTMLElement | null
        dialogRef.current?.focus({ preventScroll: true })
        return () => before?.focus?.({ preventScroll: true })
    }, [shown])

    if (!shown || typeof document === 'undefined') return null

    return createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-6 font-sans">
            <div className="absolute inset-0 bg-black/55" onClick={close} />
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-label="Super Crew"
                tabIndex={-1}
                className="relative outline-none animate-popover-in motion-reduce:animate-none"
            >
                <SuperCrewDesktopCard intro={intro} onClose={close} />
            </div>
        </div>,
        document.body
    )
}
