import React from 'react'
import { createPortal } from 'react-dom'

import { iconButtonClass } from './buttonStyles'

import { useExitGhost } from '@/shared/lib/exitGhost'
import { useBackToClose } from '@/shared/lib/useBackToClose'
import { cn } from '@/shared/lib/utils'

// mobile bottom sheet shared by the menu, inbox, session actions and settings sheets.
// - at most 85% of the screen tall, the body scrolls, the footer stays pinned
// - drag down on the handle or header to close (lists inside keep their own scroll)
// - the phone back button closes a level first (onBack), then the sheet
// - closeThen(fn) closes the sheet and runs fn after the history entry is gone, so a
//   navigation from a row is never undone by the sheet cleaning up its history entry

interface BottomSheetContextValue {
    closeThen: (fn: () => void) => void
}

const BottomSheetContext = React.createContext<BottomSheetContextValue>({
    closeThen: (fn) => fn(),
})

export const useBottomSheet = () => React.useContext(BottomSheetContext)

interface BottomSheetProps {
    isOpen: boolean
    onClose: () => void
    /** goes up one level. return true when it did. needs depth */
    onBack?: () => boolean
    /** how many levels are open now, the first one included (see useBackToClose) */
    depth?: number
    /** the names of the open levels, for a sheet that opens again when back lands on it */
    levels?: string[]
    header?: React.ReactNode
    footer?: React.ReactNode
    children: React.ReactNode
    ariaLabel: string
    className?: string
    /** lift the sheet above the on-screen keyboard. for sheets that hold a form */
    avoidKeyboard?: boolean
}

/** the space the on-screen keyboard takes at the bottom of the screen */
const useKeyboardInset = (active: boolean): number => {
    const [inset, setInset] = React.useState(0)
    React.useEffect(() => {
        if (!active || typeof window === 'undefined') return
        const vv = window.visualViewport
        if (!vv) return
        const update = () =>
            setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)))
        update()
        vv.addEventListener('resize', update)
        vv.addEventListener('scroll', update)
        return () => {
            vv.removeEventListener('resize', update)
            vv.removeEventListener('scroll', update)
            setInset(0)
        }
    }, [active])
    return inset
}

const CLOSE_DRAG_PX = 90
/** a sheet that was let go past the line but did not close goes back up after this */
const DRAG_SETTLE_MS = 250
export const BottomSheet: React.FC<BottomSheetProps> = ({
    isOpen,
    onClose,
    onBack,
    depth,
    levels,
    header,
    footer,
    children,
    ariaLabel,
    className,
    avoidKeyboard = false,
}) => {
    const keyboardInset = useKeyboardInset(isOpen && avoidKeyboard)
    const onCloseRef = React.useRef(onClose)
    const onBackRef = React.useRef(onBack)
    React.useEffect(() => {
        onCloseRef.current = onClose
        onBackRef.current = onBack
    }, [onClose, onBack])

    // back button and back swipe: up a level, then close (shared with modals)
    const { closeThen } = useBackToClose({ isOpen, onClose, onBack, depth, levels })

    // drag to close, only from the handle and header
    const [dragY, setDragY] = React.useState(0)
    const dragStartRef = React.useRef<number | null>(null)
    const settleTimerRef = React.useRef<number | null>(null)
    const onPointerDown = (e: React.PointerEvent) => {
        if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current)
        dragStartRef.current = e.clientY
        e.currentTarget.setPointerCapture(e.pointerId)
    }
    const onPointerMove = (e: React.PointerEvent) => {
        if (dragStartRef.current === null) return
        setDragY(Math.max(0, e.clientY - dragStartRef.current))
    }
    const onPointerUp = () => {
        if (dragStartRef.current === null) return
        dragStartRef.current = null
        if (dragY > CLOSE_DRAG_PX) {
            // A2: the sheet stays where the finger left it and slides down from there
            onCloseRef.current()
            settleTimerRef.current = window.setTimeout(() => setDragY(0), DRAG_SETTLE_MS)
            return
        }
        setDragY(0)
    }
    // a closed sheet opens at its own place the next time
    React.useEffect(() => {
        if (!isOpen) setDragY(0)
    }, [isOpen])
    React.useEffect(
        () => () => {
            if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current)
        },
        []
    )

    // A2: a closed sheet slides down in 180 ms and its ground fades out
    const isShown = isOpen && typeof document !== 'undefined'
    const groundRef = useExitGhost(isShown)
    const sheetRef = useExitGhost(isShown)

    React.useEffect(() => {
        if (!isOpen) return
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return
            if (onBackRef.current?.()) return
            onCloseRef.current()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [isOpen])

    const contextValue = React.useMemo(() => ({ closeThen }), [closeThen])

    if (!isOpen || typeof document === 'undefined') return null

    return createPortal(
        <BottomSheetContext.Provider value={contextValue}>
            <div
                ref={groundRef}
                data-exit="animate-sheet-ground-out"
                className="md:hidden fixed inset-0 z-[170] bg-black/55 animate-ground-in"
                onClick={() => onCloseRef.current()}
            />
            <div
                ref={sheetRef}
                data-exit="animate-sheet-out"
                role="dialog"
                aria-modal="true"
                aria-label={ariaLabel}
                className={cn(
                    'md:hidden fixed inset-x-0 bottom-0 z-[171] flex flex-col max-h-[85dvh] rounded-t-[18px] border-t border-[#2A2928] bg-[#1E1E1E] font-sans animate-sheet-in',
                    dragStartRef.current === null && 'transition-transform duration-200',
                    className
                )}
                style={{
                    transform: dragY ? `translateY(${dragY}px)` : undefined,
                    bottom: keyboardInset || undefined,
                    maxHeight: keyboardInset
                        ? `calc(100dvh - ${keyboardInset}px - 24px)`
                        : undefined,
                }}
            >
                <div
                    className="shrink-0 touch-none select-none cursor-grab"
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerUp}
                >
                    <div className="mx-auto mt-2 mb-2 h-1 w-9 rounded-full bg-[#3A3A3A]" />
                    {header}
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar px-2.5">
                    {children}
                </div>
                {footer && <div className="shrink-0 px-2.5">{footer}</div>}
                <div
                    className={
                        keyboardInset
                            ? 'shrink-0 h-2.5'
                            : 'shrink-0 h-[max(10px,env(safe-area-inset-bottom))]'
                    }
                />
            </div>
        </BottomSheetContext.Provider>,
        document.body
    )
}

/** the grey title over a sheet of rows (session and pull request options). it starts on the
 * edge of the rows: 20px (A13, A19) */
export const sheetListTitleClass = 'px-5 pb-1.5 text-[12px] text-[#7B7A79] truncate'

interface SheetHeaderProps {
    title: React.ReactNode
    onBack?: () => void
    action?: React.ReactNode
    /** the sheet is a list of rows: a title with no Back starts on the edge of the rows,
     * 20px (A19). a form sheet keeps 14px, the edge of its fields */
    rows?: boolean
}

// "‹ Title" row used by second-level sheets (inbox, rename, tags)
export const SheetHeader: React.FC<SheetHeaderProps> = ({ title, onBack, action, rows }) => (
    <div
        className={cn(
            'flex items-center justify-between gap-2 pb-2.5',
            rows && !onBack ? 'pl-5 pr-3.5' : 'px-3.5'
        )}
    >
        <div className="flex items-center gap-1 min-w-0">
            {onBack && (
                <button
                    type="button"
                    onClick={onBack}
                    onPointerDown={(e) => e.stopPropagation()}
                    aria-label="Back"
                    className={cn(
                        iconButtonClass,
                        // A25: 28px to look at, 40px to tap
                        'relative tap-area [--tap:6px] -ml-1.5 w-7 h-7 text-[#8F8E8D] hover:text-[#D6D5D4] outline-none'
                    )}
                >
                    <svg
                        viewBox="0 0 24 24"
                        className="w-[18px] h-[18px]"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    >
                        <path d="m15 6-6 6 6 6" />
                    </svg>
                </button>
            )}
            <span className="text-[16px] font-medium text-white truncate">{title}</span>
        </div>
        {action && <div onPointerDown={(e) => e.stopPropagation()}>{action}</div>}
    </div>
)

interface SheetRowProps {
    icon?: React.ReactNode
    label: React.ReactNode
    trailing?: React.ReactNode
    onClick?: () => void
    disabled?: boolean
    active?: boolean
    danger?: boolean
    /** red background, used for the "tap again to ..." confirm state */
    confirm?: boolean
}

export const SheetRow: React.FC<SheetRowProps> = ({
    icon,
    label,
    trailing,
    onClick,
    disabled,
    active,
    danger,
    confirm,
}) => (
    <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={cn(
            // W7-4: a long press on a row selects no text and opens no callout of the phone
            'w-full flex items-center gap-2.5 h-10 px-2.5 rounded-[10px] text-left text-[14px] font-medium transition-colors outline-none cursor-pointer select-none [-webkit-touch-callout:none]',
            active ? 'bg-[#262626]' : !disabled && 'active:bg-[#242424]',
            disabled && 'opacity-50 cursor-default',
            danger || confirm ? 'text-[#E57373]' : 'text-[#D6D5D4]',
            confirm && 'bg-[#E57373]/[0.08]'
        )}
    >
        {icon && (
            <span
                className={cn(
                    'flex items-center justify-center shrink-0',
                    danger || confirm ? 'text-[#E57373]' : 'text-[#8F8E8D]'
                )}
            >
                {icon}
            </span>
        )}
        <span className="flex-1 min-w-0 truncate">{label}</span>
        {trailing}
    </button>
)
