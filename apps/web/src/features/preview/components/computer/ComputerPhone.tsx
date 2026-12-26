import { Maximize2, Minimize2 } from 'lucide-react'
import React from 'react'

import { computerLineButtonClass, type StepGroup } from './ComputerParts'

import { cn } from '@/shared/lib/utils'

/**
 * The Computer tab's parts for a phone: the step list (MB1-B), the follow chip (MB2-B), and
 * the sideways bar and its step panel (MB3-B, MB3-C). A phone only watches (TK1-B). The look
 * is the tab's own (ComputerParts)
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

/**
 * MB3-C: at the top right of the upright picture: full screen. Where the browser allows it
 * (Android) the phone goes full screen and turns sideways; elsewhere (iPhone) the view turns
 * with CSS
 */
export const ComputerTurnButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
    <button
        type="button"
        data-testid="computer-turn"
        aria-label="Full screen"
        title="Full screen"
        onClick={onClick}
        className={cn(
            floatingClass,
            'absolute right-2 top-2 z-20 grid h-8 w-8 place-items-center rounded-[8px] text-white outline-none cursor-pointer active:bg-[#2A2A2A] focus-visible:border-[#87B2F4]'
        )}
    >
        <Maximize2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
    </button>
)

/**
 * MB3-B: the one small bar of the sideways view, floating at the bottom centre: the step's
 * words, Steps (opens the step panel), Back to live while a step shows, and the ⋯ menu.
 * MB3-C: `onLeave` adds the way out of the turned view. Hidden (`isHidden`) after 3 s with no
 * touch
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
    menu?: React.ReactNode
}> = ({
    words,
    stepCount,
    isListOpen,
    onToggleList,
    backLabel,
    onBackToLive,
    isHidden,
    onLeave,
    menu,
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
        <div
            className={cn(
                floatingClass,
                'flex h-9 max-w-full items-center gap-2 rounded-[11px] px-2 text-[12px] text-[#C9C8C6]'
            )}
        >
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
                    className="btn-press inline-flex h-6 shrink-0 items-center rounded-[6px] bg-[#0066F5] px-2.5 text-[12px] font-medium text-white hover:bg-[#1A75F6] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#87B2F4]"
                >
                    {backLabel}
                </button>
            )}
            {menu}
            {onLeave && (
                <button
                    type="button"
                    data-testid="computer-turn-leave"
                    aria-label="Leave full screen"
                    title="Leave full screen"
                    onClick={onLeave}
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-[6px] text-[#A3A2A0] hover:text-white outline-none cursor-pointer focus-visible:bg-white/[0.06]"
                >
                    <Minimize2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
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
