import React from 'react'
import { createPortal } from 'react-dom'

import { Collapse, ROW, TrailingChevron } from './StepRows'

import { computerStepWords } from '@/features/chat/lib/computerSteps'
import { stepFailed, type CommandBlock } from '@/features/chat/lib/toolSteps'
import { useComputerStepOf } from '@/features/preview/hooks/useComputerActivity'
import {
    getComputerActivity,
    loadComputerSteps,
    stepClock,
    stepOfToolCall,
} from '@/features/preview/lib/computerActivity'
import { requestComputerStep } from '@/features/preview/lib/computerScreen'
import { requestWorkspaceTab } from '@/features/preview/lib/workspaceTabRequest'
import { cssRect, viewportSize } from '@/shared/lib/pageZoom'
import { cn } from '@/shared/lib/utils'

/**
 * DT2-B and DT4-A: a turn's computer and browser steps under one row, "Used the computer ·
 * 4 steps", that opens the Computer tab. Each step shows its picture on hover and opens the
 * Computer tab on that step on click. The tab never changes by itself.
 */

type StepState = 'done' | 'failed' | 'live'

const stateOf = (block: CommandBlock): StepState =>
    block.status === 'running' ? 'live' : stepFailed(block) ? 'failed' : 'done'

const Dot: React.FC<{ state: StepState }> = ({ state }) => (
    <span
        aria-hidden="true"
        data-step-state={state}
        className={cn(
            'h-[6px] w-[6px] shrink-0 rounded-full',
            state === 'live' && 'bg-[#87B2F4]',
            state === 'failed' && 'bg-[#F87171]',
            state === 'done' && 'bg-[#5E5D5C]'
        )}
    />
)

const openComputer = () => requestWorkspaceTab('desktop')

/** opens the Computer tab on the step a tool call made, once it is known */
const openComputerOnStep = (sessionId: string | null | undefined, toolCallId: string) => {
    openComputer()
    if (!sessionId) return
    const known = stepOfToolCall(getComputerActivity(sessionId), toolCallId)
    if (known) {
        requestComputerStep(sessionId, known.stepId)
        return
    }
    void loadComputerSteps(sessionId).then(() => {
        const step = stepOfToolCall(getComputerActivity(sessionId), toolCallId)
        if (step) requestComputerStep(sessionId, step.stepId)
    })
}

const POPOVER_WIDTH = 200
const PICTURE_HEIGHT = 150
const POPOVER_HEIGHT = PICTURE_HEIGHT + 30
const HOVER_DELAY_MS = 120

/** the picture of one step and its time, beside the hovered row */
const StepPicturePopover: React.FC<{
    anchor: HTMLElement
    sessionId: string
    toolCallId: string
}> = ({ anchor, sessionId, toolCallId }) => {
    const { step, picture, isUnknown } = useComputerStepOf(sessionId, toolCallId, true)
    const [place] = React.useState(() => {
        const rect = cssRect(anchor)
        const viewport = viewportSize()
        const below = rect.bottom + 4
        const top = below + POPOVER_HEIGHT > viewport.height ? rect.top - 4 - POPOVER_HEIGHT : below
        const left = Math.max(8, Math.min(rect.left + 14, viewport.width - POPOVER_WIDTH - 8))
        return { top: Math.max(8, top), left }
    })
    if (isUnknown || typeof document === 'undefined') return null
    return createPortal(
        <div
            role="tooltip"
            data-testid="computer-step-popover"
            className="fixed z-[200] w-[200px] rounded-[8px] border border-[#333] bg-[#1E1E1E] p-[5px] shadow-[0_10px_24px_rgba(0,0,0,0.65)] pointer-events-none font-sans"
            style={{ top: place.top, left: place.left }}
        >
            {picture ? (
                <img
                    src={picture}
                    alt=""
                    data-testid="computer-step-picture"
                    className="block h-[150px] w-full rounded-[5px] bg-white object-contain"
                />
            ) : picture === undefined ? (
                <div className="h-[150px] w-full rounded-[5px] bg-[#262626] motion-safe:animate-pulse" />
            ) : null}
            <div className="px-[2px] pt-[4px] text-[11px] text-[#8E8D8C]">
                {step ? `${stepClock(step.at)} · ` : ''}click to open in Computer
            </div>
        </div>,
        document.body
    )
}

/** one step: "Clicked at 412, 300"; hover shows its picture, a click opens it in Computer */
const ComputerStepRow: React.FC<{ block: CommandBlock; sessionId?: string | null }> = ({
    block,
    sessionId,
}) => {
    const { verb, target } = computerStepWords(block)
    const state = stateOf(block)
    const rowRef = React.useRef<HTMLButtonElement | null>(null)
    // the hovered row, once the mouse rests on it
    const [anchor, setAnchor] = React.useState<HTMLElement | null>(null)
    const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

    const stopTimer = () => {
        if (timerRef.current) clearTimeout(timerRef.current)
        timerRef.current = null
    }
    React.useEffect(() => stopTimer, [])

    // a mouse only: a tap on a phone opens the step, with no picture first
    const handleEnter = (event: React.PointerEvent) => {
        if (event.pointerType && event.pointerType !== 'mouse') return
        stopTimer()
        timerRef.current = setTimeout(() => setAnchor(rowRef.current), HOVER_DELAY_MS)
    }
    const handleLeave = () => {
        stopTimer()
        setAnchor(null)
    }
    const handleClick = () => {
        handleLeave()
        openComputerOnStep(sessionId, block.toolCallId)
    }

    const failure = state === 'failed' ? block.output?.trim() : ''
    return (
        <div className="min-w-0" onPointerEnter={handleEnter} onPointerLeave={handleLeave}>
            <button
                ref={rowRef}
                type="button"
                data-testid="computer-step-row"
                onClick={handleClick}
                title={failure || undefined}
                className={cn(ROW, 'cursor-pointer hover:text-[#C4C3C2]')}
            >
                <Dot state={state} />
                <span className="shrink-0">{verb}</span>
                {target && <span className="min-w-0 truncate text-[#D6D5D4]">{target}</span>}
            </button>
            {anchor && sessionId && (
                <StepPicturePopover
                    anchor={anchor}
                    sessionId={sessionId}
                    toolCallId={block.toolCallId}
                />
            )}
        </div>
    )
}

/**
 * "Used the computer · 4 steps": the words open the Computer tab, the chevron shows the steps.
 * Open while the turn is live, closed after; a click on the chevron wins
 */
export const ComputerStepsRow: React.FC<{
    blocks: CommandBlock[]
    active: boolean
    sessionId?: string | null
}> = React.memo(({ blocks, active, sessionId }) => {
    const [toggled, setToggled] = React.useState<boolean | null>(null)
    const [wasActive, setWasActive] = React.useState(active)
    if (active && !wasActive) setWasActive(true)
    const open = toggled ?? (active || wasActive)

    const states = blocks.map(stateOf)
    const state: StepState = states.includes('live')
        ? 'live'
        : states.every((s) => s === 'failed')
          ? 'failed'
          : 'done'
    const count = blocks.length

    return (
        <div className="min-w-0" data-testid="computer-steps">
            <div className={ROW}>
                <button
                    type="button"
                    onClick={openComputer}
                    data-testid="computer-steps-open"
                    className="flex min-w-0 items-center gap-[7px] cursor-pointer hover:text-[#C4C3C2]"
                >
                    <Dot state={state} />
                    <span className="truncate">
                        {state === 'live' ? 'Using the computer' : 'Used the computer'}
                        <span className="text-[#5E5D5C]"> · </span>
                        {count} {count === 1 ? 'step' : 'steps'}
                    </span>
                </button>
                <button
                    type="button"
                    onClick={() => setToggled(!open)}
                    aria-expanded={open}
                    aria-label={open ? 'Hide steps' : 'Show steps'}
                    className="flex items-center px-1 cursor-pointer outline-none"
                >
                    <TrailingChevron open={open} />
                </button>
            </div>
            <Collapse open={open}>
                <div className="my-[2px] ml-[2px] flex flex-col gap-[1px] pl-[13px]">
                    {blocks.map((block) => (
                        <ComputerStepRow
                            key={block.toolCallId}
                            block={block}
                            sessionId={sessionId}
                        />
                    ))}
                </div>
            </Collapse>
        </div>
    )
})
ComputerStepsRow.displayName = 'ComputerStepsRow'
