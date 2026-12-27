import React from 'react'
import { createPortal } from 'react-dom'

import { BottomSheet, SheetHeader } from './BottomSheet'
import { CloseButton } from './CloseButton'
import { Icons } from './Icons'

import { useExitGhost } from '@/shared/lib/exitGhost'
import { useBackToClose } from '@/shared/lib/useBackToClose'
import { useDialogFocus } from '@/shared/lib/useDialogFocus'
import { useIsPhone } from '@/shared/lib/useIsPhone'

/** true inside a dialog that is shown as a bottom sheet, so its buttons can go full width */
export const ModalSheetContext = React.createContext(false)

interface ModalProps {
    isOpen: boolean
    onClose: () => void
    title: string
    description?: string
    children: React.ReactNode
    maxWidth?: string
    /** kept so callers compile: every dialog now has the one (premium) look */
    variant?: 'default' | 'premium'
    showLogo?: boolean
    banner?: React.ReactNode
    /** a tile left of the title, with the description under the title beside it */
    icon?: React.ReactNode
    /** phones show this dialog as a bottom sheet. desktop keeps the centered dialog */
    sheetOnPhone?: boolean
    /** the back button or back swipe closed the centered dialog. default: onClose */
    onBackPress?: () => void
    /** extra classes of the full-screen layer, e.g. to center beside a sidebar */
    overlayClassName?: string
}

export const Modal: React.FC<ModalProps> = ({
    isOpen,
    onClose,
    title,
    description,
    children,
    maxWidth = 'max-w-[480px]',
    showLogo = false,
    banner,
    icon,
    sheetOnPhone = false,
    overlayClassName,
    onBackPress,
}) => {
    const isPhone = useIsPhone()
    const asSheet = sheetOnPhone && isPhone
    // back button and back swipe close the modal instead of leaving the page. the bottom
    // sheet does this itself
    useBackToClose({ isOpen: isOpen && !asSheet, onClose: onBackPress ?? onClose })

    // Esc closes the centered dialog. a menu or field inside it that used Esc first
    // (defaultPrevented) keeps the dialog open. the bottom sheet does this itself
    const onCloseRef = React.useRef(onClose)
    React.useEffect(() => {
        onCloseRef.current = onClose
    }, [onClose])
    React.useEffect(() => {
        if (!isOpen || asSheet) return
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
            event.preventDefault()
            onCloseRef.current()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [isOpen, asSheet])

    // A2: a closed dialog fades out in 90 ms, with the ground behind it
    const exitRef = useExitGhost(isOpen && !asSheet)

    // X1: the focus goes to the main button (or the field that asks for it), Tab stays in
    // the dialog, and a close gives the focus back to the button that opened it
    const dialogRef = useDialogFocus(isOpen && !asSheet)

    if (!isOpen) return null

    if (asSheet) {
        return (
            <ModalSheetContext.Provider value={true}>
                <BottomSheet
                    isOpen
                    onClose={onClose}
                    ariaLabel={title}
                    header={
                        <>
                            {/* the banner sits under the handle, above the title (P2) */}
                            {banner && (
                                <div className="relative mb-3 overflow-hidden">
                                    {banner}
                                    {/* a sheet with a banner gets an X over the picture. it stops
                                        the pointer down so the drag handle does not take the tap */}
                                    <CloseButton
                                        onClick={onClose}
                                        onPointerDown={(e) => e.stopPropagation()}
                                        className="absolute top-2 right-2.5 z-10 rounded-full bg-black/60 hover:bg-black/80 active:bg-black/80 text-[#E1E1E1] hover:text-white"
                                    />
                                </div>
                            )}
                            {icon ? (
                                <div className="flex items-center gap-3 px-3.5 pb-3">
                                    {icon}
                                    <div className="min-w-0">
                                        <p className="truncate text-[16px] font-medium leading-5 text-white">
                                            {title}
                                        </p>
                                        {description && (
                                            <p className="text-[13px] leading-[19px] text-[#8F8E8D]">
                                                {description}
                                            </p>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                <SheetHeader title={title} />
                            )}
                        </>
                    }
                    avoidKeyboard
                >
                    <div className="flex flex-col gap-3 px-1 pt-0.5 pb-1.5">
                        {description && !icon && (
                            <p className="text-[13px] text-[#8F8E8D] leading-relaxed">
                                {description}
                            </p>
                        )}
                        {children}
                    </div>
                </BottomSheet>
            </ModalSheetContext.Provider>
        )
    }

    // one dialog look for every caller (M5). the default width reads as the 360px dialog
    const dialogMaxWidth = maxWidth === 'max-w-[480px]' ? 'max-w-[360px]' : maxWidth
    return createPortal(
        <div
            ref={exitRef}
            className={`fixed inset-0 z-[9999] flex items-center justify-center p-4 pointer-events-auto ${overlayClassName ?? ''}`}
        >
            <div
                data-exit="animate-ground-out"
                className="absolute inset-0 bg-black/50 animate-ground-in"
                onClick={onClose}
            />
            <div
                ref={dialogRef}
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-label={title}
                data-exit="animate-popover-out"
                className={`relative group w-full ${dialogMaxWidth} bg-[#1E1E1E] border border-[#272727] rounded-[20px] shadow-2xl overflow-hidden outline-none animate-popover-in`}
            >
                {banner ? (
                    // over a banner: a dark round X, always shown on touch screens (P2)
                    <button
                        type="button"
                        aria-label="Close"
                        onClick={onClose}
                        className="absolute top-3 right-3 z-20 w-7 h-7 rounded-full bg-black/60 hover:bg-black/80 active:bg-black/80 flex items-center justify-center text-[#E1E1E1] hover:text-white transition-[background-color,color,opacity] cursor-pointer opacity-100 md:opacity-0 md:group-hover:opacity-100 md:[@media(hover:none)]:opacity-100 focus-visible:opacity-100"
                    >
                        <Icons.X className="w-4 h-4 stroke-[1.5]" />
                    </button>
                ) : (
                    <CloseButton onClick={onClose} className="absolute top-4 right-4 z-10" />
                )}

                {banner}

                <div className="p-6 sm:py-6.5 sm:px-6">
                    <div className="flex flex-col mb-4.5">
                        {showLogo && (
                            <div className="mb-3.5 select-none inline-block text-[#D6D5D4]">
                                <Icons.DecemberLogo className="w-8 h-8" />
                            </div>
                        )}
                        {icon ? (
                            <div className="flex items-center gap-3 pr-6">
                                {icon}
                                <div className="min-w-0">
                                    <h2 className="text-[16px] font-medium text-white leading-5">
                                        {title}
                                    </h2>
                                    {description && (
                                        <p className="text-[13px] leading-[19px] text-[#8F8E8D]">
                                            {description}
                                        </p>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <>
                                <h2 className="text-[18px] font-medium text-white tracking-tight leading-tight mb-1.5 pr-6">
                                    {title}
                                </h2>
                                {description && (
                                    <p className="text-[13px] text-[#8F8E8D] leading-relaxed font-normal">
                                        {description}
                                    </p>
                                )}
                            </>
                        )}
                    </div>
                    {children}
                </div>
            </div>
        </div>,
        document.body
    )
}
