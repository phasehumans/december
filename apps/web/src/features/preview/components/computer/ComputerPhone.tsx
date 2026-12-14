import React from 'react'

import { computerLineButtonClass, type StepGroup } from './ComputerParts'

import { XK, diffTyped } from '@/features/preview/lib/computerKeys'
import { cn } from '@/shared/lib/utils'

/**
 * The Computer tab's parts for a phone: the step list (MB1-B), the follow chip (MB2-B), the
 * sideways bar and its step panel (MB3-B, MB3-C), and the keys of a phone that has the screen
 * (MB4-B). The look is the tab's own (ComputerParts)
 */

/** the dark floating surface of the sideways bar and the chips on the picture (MB3-B) */
const floatingClass = 'border border-[#333] bg-[rgba(17,17,20,.9)]'

/** HH:MM of a step in the user's own time; nothing for a step with no time */
const stepTime = (at: number) => {
    if (!Number.isFinite(at) || at <= 0) return ''
    return new Date(at).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    })
}

/**
 * MB1-B: the steps as a list that scrolls: number, words, time. The row of the step you look
 * at is lit, later rows are grey (as the desktop's pictures, ST2-G). Steps with the same
 * words in a row are one row with "×3" (ST4-B). The lit row stays in view, so the newest
 * step does while live
 */
export const ComputerStepList: React.FC<{
    groups: StepGroup[]
    /** the step shown now, as a place in the whole list; null: live (the last one) */
    index: number | null
    onPick: (group: StepGroup) => void
    className?: string
    testId?: string
}> = ({ groups, index, onPick, className, testId = 'computer-step-list' }) => {
    const listRef = React.useRef<HTMLDivElement | null>(null)
    const shownAt = index ?? groups[groups.length - 1]?.end ?? -1
    const current = groups.findIndex((group) => shownAt >= group.start && shownAt <= group.end)

    React.useEffect(() => {
        const list = listRef.current
        if (!list || current < 0) return
        if (current === groups.length - 1) {
            list.scrollTop = list.scrollHeight
            return
        }
        const row = list.children[current] as HTMLElement | undefined
        if (row && typeof row.scrollIntoView === 'function')
            row.scrollIntoView({ block: 'nearest' })
    }, [current, groups.length])

    return (
        <div
            ref={listRef}
            data-testid={testId}
            className={cn(
                'flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-[var(--ws-bg,#191919)] no-scrollbar',
                className
            )}
        >
            {groups.map((group, at) => {
                const isCurrent = at === current
                const isLater = current >= 0 && at > current
                const times = group.end - group.start + 1
                return (
                    <button
                        key={group.step.id}
                        type="button"
                        data-testid="computer-step-row"
                        data-later={isLater || undefined}
                        aria-current={isCurrent || undefined}
                        onClick={() => onPick(group)}
                        className={cn(
                            'flex h-[30px] w-full shrink-0 items-center gap-2 px-3 text-left text-[12px] outline-none cursor-pointer transition-opacity focus-visible:bg-[#232323]',
                            isCurrent ? 'bg-[#232323] text-white' : 'text-[#A3A2A0]',
                            isLater && 'opacity-40'
                        )}
                    >
                        <span className="w-6 shrink-0 text-right font-mono text-[11px] text-[#5E5D5C]">
                            {group.end + 1}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                            {group.name}
                            {times > 1 && <span className="text-[#5E5D5C]"> ×{times}</span>}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-[#5E5D5C]">
                            {stepTime(group.step.at)}
                        </span>
                    </button>
                )
            })}
        </div>
    )
}

/**
 * MB2-B: a small chip at the top left of the picture, only while a watched screen is zoomed:
 * "Following December" (lit) or "Follow" (a tap turns it on)
 */
export const ComputerChip: React.FC<{
    label: string
    isLit: boolean
    onClick: () => void
    testId?: string
}> = ({ label, isLit, onClick, testId }) => (
    <button
        type="button"
        data-testid={testId}
        aria-pressed={isLit}
        onClick={onClick}
        className={cn(
            'absolute left-2 top-2 z-20 inline-flex h-6 items-center rounded-[11px] border px-2.5 text-[11.5px] font-medium outline-none cursor-pointer focus-visible:border-[#87B2F4]',
            isLit
                ? 'border-[#24406E] bg-[#15233A]/90 text-[#CFE0FF]'
                : cn(floatingClass, 'text-[#A3A2A0]')
        )}
    >
        {label}
    </button>
)

/** MB3-C: at the top right of the upright picture: the sideways view without turning the phone */
export const ComputerTurnButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
    <button
        type="button"
        data-testid="computer-turn"
        aria-label="Show the screen sideways"
        onClick={onClick}
        className={cn(
            floatingClass,
            'absolute right-2 top-2 z-20 grid h-7 w-7 place-items-center rounded-[8px] text-[14px] leading-none text-white outline-none cursor-pointer focus-visible:border-[#87B2F4]'
        )}
    >
        ⤢
    </button>
)

/**
 * MB4-B: while the user has the screen every touch on it is the computer's (two fingers
 * scroll there), so the zoomed view moves with these arrows. One shows at each edge that has
 * more of the screen behind it
 */
export const ComputerPanArrows: React.FC<{
    /** the scrolling box around the screen */
    stage: HTMLElement | null
    /** the size of what scrolls in it, and of the stage itself */
    content: { width: number; height: number }
    view: { width: number; height: number }
}> = ({ stage, content, view }) => {
    const [at, setAt] = React.useState({ left: 0, top: 0 })
    const read = React.useCallback(() => {
        if (!stage) return
        const next = { left: stage.scrollLeft, top: stage.scrollTop }
        setAt((prev) => (prev.left === next.left && prev.top === next.top ? prev : next))
    }, [stage])
    React.useEffect(() => {
        if (!stage) return
        read()
        stage.addEventListener('scroll', read)
        return () => stage.removeEventListener('scroll', read)
    }, [stage, read, content.width, content.height])

    const move = (dx: number, dy: number) => {
        if (!stage) return
        // 60% of what shows, never past the far edge; the stage's own CSS makes it a glide
        const most = (size: number, shown: number) => Math.max(0, size - shown)
        const step = (now: number, by: number, limit: number) =>
            Math.round(Math.min(limit, Math.max(0, now + by)))
        stage.scrollLeft = step(
            stage.scrollLeft,
            dx * view.width * 0.6,
            most(content.width, view.width)
        )
        stage.scrollTop = step(
            stage.scrollTop,
            dy * view.height * 0.6,
            most(content.height, view.height)
        )
        read()
    }

    const arrows = [
        {
            name: 'left',
            glyph: '◀',
            dx: -1,
            dy: 0,
            show: at.left > 1,
            place: 'left-1.5 top-1/2 -translate-y-1/2',
        },
        {
            name: 'right',
            glyph: '▶',
            dx: 1,
            dy: 0,
            show: at.left + view.width < content.width - 1,
            place: 'right-1.5 top-1/2 -translate-y-1/2',
        },
        {
            name: 'up',
            glyph: '▲',
            dx: 0,
            dy: -1,
            show: at.top > 1,
            place: 'top-1.5 left-1/2 -translate-x-1/2',
        },
        {
            name: 'down',
            glyph: '▼',
            dx: 0,
            dy: 1,
            show: at.top + view.height < content.height - 1,
            place: 'bottom-1.5 left-1/2 -translate-x-1/2',
        },
    ]
    return (
        <>
            {arrows
                .filter((arrow) => arrow.show)
                .map((arrow) => (
                    <button
                        key={arrow.name}
                        type="button"
                        data-testid={`computer-pan-${arrow.name}`}
                        aria-label={`Move the view ${arrow.name}`}
                        onClick={() => move(arrow.dx, arrow.dy)}
                        className={cn(
                            floatingClass,
                            'absolute z-20 grid h-7 w-7 place-items-center rounded-full text-[9px] text-white outline-none cursor-pointer focus-visible:border-[#87B2F4]',
                            arrow.place
                        )}
                    >
                        {arrow.glyph}
                    </button>
                ))}
        </>
    )
}

/**
 * what the hidden field holds between two keys, as noVNC's own page does: a phone's keyboard
 * says nothing for Backspace in an empty field
 */
const KEYBOARD_BASE = '________'

/** keys a keyboard names itself (a phone names few: most come as text) */
const NAMED_KEYS: Record<string, { keysym: number; code: string }> = {
    Enter: { keysym: XK.Return, code: 'Enter' },
    Backspace: { keysym: XK.BackSpace, code: 'Backspace' },
    Tab: { keysym: XK.Tab, code: 'Tab' },
    Escape: { keysym: XK.Escape, code: 'Escape' },
    ArrowLeft: { keysym: XK.Left, code: 'ArrowLeft' },
    ArrowUp: { keysym: XK.Up, code: 'ArrowUp' },
    ArrowRight: { keysym: XK.Right, code: 'ArrowRight' },
    ArrowDown: { keysym: XK.Down, code: 'ArrowDown' },
}

const ROW_KEYS: Array<{ label: string; name: string; keysym: number; code: string }> = [
    { label: 'Esc', name: 'Esc', keysym: XK.Escape, code: 'Escape' },
    { label: 'Tab', name: 'Tab', keysym: XK.Tab, code: 'Tab' },
    { label: 'Enter', name: 'Enter', keysym: XK.Return, code: 'Enter' },
    { label: '◀', name: 'Left', keysym: XK.Left, code: 'ArrowLeft' },
    { label: '▲', name: 'Up', keysym: XK.Up, code: 'ArrowUp' },
    { label: '▼', name: 'Down', keysym: XK.Down, code: 'ArrowDown' },
    { label: '▶', name: 'Right', keysym: XK.Right, code: 'ArrowRight' },
]

/** a key of the row keeps the focus where it is, so the phone's keyboard stays open */
const keepFocus = (event: React.MouseEvent) => event.preventDefault()

/**
 * MB4-B: one row of keys while the user has the screen on a phone: ⌨ opens the phone's
 * keyboard, Paste, Esc, Tab, Enter and the four arrows. ⌨ gives the focus to a field nobody
 * sees (16 px text, so iOS does not zoom the page); what the keyboard does to it is sent as
 * keys: `onText` for new text, `onKey` for Backspace, Enter and the named keys
 */
export const ComputerKeyRow: React.FC<{
    onKey: (keysym: number, code: string) => void
    onText: (text: string) => void
    onPaste: () => void
    /** the phone's keyboard opened or closed */
    onKeyboard?: (isOpen: boolean) => void
    /** the zoom of the user's view: lit at 2x; a tap shows the whole screen, and zooms again */
    isZoomed: boolean
    onZoom: () => void
    className?: string
}> = ({ onKey, onText, onPaste, onKeyboard, isZoomed, onZoom, className }) => {
    const inputRef = React.useRef<HTMLInputElement | null>(null)
    const [isKeyboardOpen, setIsKeyboardOpen] = React.useState(false)
    const onKeyRef = React.useRef(onKey)
    const onTextRef = React.useRef(onText)
    const onKeyboardRef = React.useRef(onKeyboard)
    React.useEffect(() => {
        onKeyRef.current = onKey
        onTextRef.current = onText
        onKeyboardRef.current = onKeyboard
    }, [onKey, onText, onKeyboard])

    React.useEffect(() => {
        const input = inputRef.current
        if (!input) return
        // what the field held after the last send
        let last = KEYBOARD_BASE
        let isComposing = false
        let isOpen = false
        let endTimer: ReturnType<typeof setTimeout> | null = null
        const reset = () => {
            input.value = KEYBOARD_BASE
            last = KEYBOARD_BASE
            input.setSelectionRange(KEYBOARD_BASE.length, KEYBOARD_BASE.length)
        }
        const send = () => {
            const { backspaces, text } = diffTyped(last, input.value)
            for (let count = 0; count < backspaces; count += 1) {
                onKeyRef.current(XK.BackSpace, 'Backspace')
            }
            if (text) onTextRef.current(text)
            // a word the keyboard still writes (Android) stays: only its changes are sent
            if (isComposing) last = input.value
            else reset()
        }
        const onBeforeInput = (event: InputEvent) => {
            // Enter changes no text in a one-line field
            if (event.inputType !== 'insertLineBreak' && event.inputType !== 'insertParagraph') {
                return
            }
            event.preventDefault()
            onKeyRef.current(XK.Return, 'Enter')
        }
        const onKeyDown = (event: KeyboardEvent) => {
            const key = NAMED_KEYS[event.key]
            // "Unidentified" (most keys of a phone) and a word in the making come as input
            if (!key || event.isComposing) return
            event.preventDefault()
            onKeyRef.current(key.keysym, key.code)
        }
        const onCompositionStart = () => {
            isComposing = true
        }
        const onCompositionEnd = () => {
            isComposing = false
            // after the browser's own last change of the field (Safari changes it after this)
            if (endTimer) clearTimeout(endTimer)
            endTimer = setTimeout(() => {
                if (!isComposing) send()
            }, 0)
        }
        const setOpen = (next: boolean) => {
            if (isOpen === next) return
            isOpen = next
            setIsKeyboardOpen(next)
            onKeyboardRef.current?.(next)
        }
        const onFocus = () => {
            reset()
            setOpen(true)
        }
        const onBlur = () => setOpen(false)
        input.addEventListener('input', send)
        input.addEventListener('beforeinput', onBeforeInput)
        input.addEventListener('keydown', onKeyDown)
        input.addEventListener('compositionstart', onCompositionStart)
        input.addEventListener('compositionend', onCompositionEnd)
        input.addEventListener('focus', onFocus)
        input.addEventListener('blur', onBlur)
        return () => {
            if (endTimer) clearTimeout(endTimer)
            input.removeEventListener('input', send)
            input.removeEventListener('beforeinput', onBeforeInput)
            input.removeEventListener('keydown', onKeyDown)
            input.removeEventListener('compositionstart', onCompositionStart)
            input.removeEventListener('compositionend', onCompositionEnd)
            input.removeEventListener('focus', onFocus)
            input.removeEventListener('blur', onBlur)
            // the row goes (Give back) with the keyboard open
            setOpen(false)
        }
    }, [])

    const toggleKeyboard = () => {
        const input = inputRef.current
        if (!input) return
        // in the tap itself: iOS opens its keyboard only then
        if (isKeyboardOpen) input.blur()
        else input.focus({ preventScroll: true })
    }

    return (
        <div
            data-testid="computer-key-row"
            className={cn(
                'relative flex h-[38px] shrink-0 items-center gap-1.5 overflow-x-auto border-t border-[#262626] bg-[var(--ws-bg,#191919)] px-3 no-scrollbar',
                className
            )}
        >
            <input
                ref={inputRef}
                type="text"
                data-testid="computer-keyboard-input"
                aria-label="Type on the computer"
                defaultValue={KEYBOARD_BASE}
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="enter"
                tabIndex={-1}
                className="pointer-events-none absolute bottom-0 left-0 h-px w-px border-0 bg-transparent p-0 opacity-0 outline-none"
                style={{ fontSize: 16 }}
            />
            <button
                type="button"
                aria-label="Keyboard"
                aria-pressed={isKeyboardOpen}
                onMouseDown={keepFocus}
                onClick={toggleKeyboard}
                className={cn(
                    computerLineButtonClass,
                    'text-[14px]',
                    isKeyboardOpen && 'border-[#555] bg-[#333231]'
                )}
            >
                ⌨
            </button>
            <button
                type="button"
                onMouseDown={keepFocus}
                onClick={onPaste}
                className={computerLineButtonClass}
            >
                Paste
            </button>
            {ROW_KEYS.map((key) => (
                <button
                    key={key.name}
                    type="button"
                    aria-label={key.name}
                    onMouseDown={keepFocus}
                    onClick={() => onKey(key.keysym, key.code)}
                    className={cn(computerLineButtonClass, key.label !== key.name && 'text-[9px]')}
                >
                    {key.label}
                </button>
            ))}
            {/* in the row, not on the picture: nothing may sit on a screen the user works on */}
            <button
                type="button"
                data-testid="computer-control-zoom"
                aria-label="Zoom"
                aria-pressed={isZoomed}
                onMouseDown={keepFocus}
                onClick={onZoom}
                className={cn(computerLineButtonClass, isZoomed && 'border-[#555] bg-[#333231]')}
            >
                2×
            </button>
        </div>
    )
}

/**
 * MB3-B: the one small bar of the sideways view, floating at the bottom centre: the step's
 * words, Steps (opens the step panel), Back to live while a step shows, and what the tab puts
 * in it (the Agent | You switch, the ⋯ menu, the keys of a user who has the screen). MB3-C:
 * `onLeave` adds the ✕ of the turned view. Hidden (`isHidden`) after 3 s with no touch
 */
export const ComputerFloatingBar: React.FC<{
    words: string
    stepCount: number
    isListOpen: boolean
    onToggleList: () => void
    /** a step's picture shows: the way back, with its words */
    backLabel?: string | null
    onBackToLive: () => void
    isHidden: boolean
    onLeave?: () => void
    control?: React.ReactNode
    menu?: React.ReactNode
    keys?: React.ReactNode
}> = ({
    words,
    stepCount,
    isListOpen,
    onToggleList,
    backLabel,
    onBackToLive,
    isHidden,
    onLeave,
    control,
    menu,
    keys,
}) => (
    <div
        data-testid="computer-floating-bar"
        data-hidden={isHidden || undefined}
        aria-hidden={isHidden || undefined}
        className={cn(
            'absolute bottom-2.5 left-1/2 z-30 flex max-w-[calc(100%-24px)] -translate-x-1/2 flex-col items-center gap-1.5 font-sans transition-[opacity,transform] duration-200 motion-reduce:transition-none',
            isHidden && 'pointer-events-none translate-y-2 opacity-0'
        )}
    >
        {keys}
        <div
            className={cn(
                floatingClass,
                'flex h-9 max-w-full items-center gap-2 rounded-[11px] px-2 text-[12px] text-[#C9C8C6]'
            )}
        >
            {control}
            <span
                data-testid="computer-floating-words"
                role="status"
                className="min-w-0 max-w-[240px] truncate px-1"
            >
                {words}
            </span>
            {stepCount > 0 && (
                <button
                    type="button"
                    data-testid="computer-floating-steps"
                    aria-expanded={isListOpen}
                    onClick={onToggleList}
                    className={cn(
                        computerLineButtonClass,
                        isListOpen && 'border-[#555] bg-[#333231]'
                    )}
                >
                    Steps <span className="text-[#A3A2A0]">{stepCount}</span>
                </button>
            )}
            {backLabel && (
                <button
                    type="button"
                    data-testid="computer-floating-live"
                    onClick={onBackToLive}
                    className="inline-flex h-6 shrink-0 items-center rounded-[6px] bg-[#0066F5] px-2.5 text-[12px] font-medium text-white hover:bg-[#1A75F6] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#87B2F4]"
                >
                    {backLabel}
                </button>
            )}
            {menu}
            {onLeave && (
                <button
                    type="button"
                    data-testid="computer-turn-leave"
                    aria-label="Leave the sideways view"
                    onClick={onLeave}
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-[6px] text-[12px] text-[#A3A2A0] hover:text-white outline-none cursor-pointer focus-visible:bg-white/[0.06]"
                >
                    ✕
                </button>
            )}
        </div>
    </div>
)

/** MB3-B: the step list of the sideways view: a panel that slides over the right third */
export const ComputerStepsPanel: React.FC<{
    isOpen: boolean
    groups: StepGroup[]
    index: number | null
    onPick: (group: StepGroup) => void
}> = ({ isOpen, groups, index, onPick }) => (
    <div
        data-testid="computer-steps-panel"
        data-open={isOpen || undefined}
        aria-hidden={!isOpen || undefined}
        className={cn(
            'absolute bottom-0 right-0 top-0 z-[25] flex w-1/3 min-w-[200px] flex-col border-l border-[#333] bg-[rgba(17,17,20,.94)] pb-14 pt-1 transition-transform duration-200 motion-reduce:transition-none',
            isOpen ? 'translate-x-0' : 'pointer-events-none translate-x-full'
        )}
    >
        {isOpen && (
            <ComputerStepList
                groups={groups}
                index={index}
                onPick={onPick}
                className="bg-transparent"
                testId="computer-panel-steps"
            />
        )}
    </div>
)
