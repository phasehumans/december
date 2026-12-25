import React from 'react'

import type { MessageBlock } from '@/features/chat/types'

import {
    ActivityTracker,
    STAR_FRAMES,
    STAR_FRAME_MS,
    STAR_STALLED_FRAME_MS,
} from '@/features/chat/lib/activity'
import { useReducedMotion } from '@/features/chat/lib/useReducedMotion'
import { cn } from '@/shared/lib/utils'

const STAR = '#89B4F8'
const WARN = '#FDD663'

/** the CLI's breathing ✱; still when motion is reduced or the turn waits for the user */
const BreathingStar: React.FC<{ warn: boolean; still: boolean; slow: boolean }> = ({
    warn,
    still,
    slow,
}) => {
    const reduced = useReducedMotion()
    const [frame, setFrame] = React.useState(3)
    const moving = !reduced && !still
    React.useEffect(() => {
        if (!moving) return
        const timer = setInterval(
            () => setFrame((value) => (value + 1) % STAR_FRAMES.length),
            slow ? STAR_STALLED_FRAME_MS : STAR_FRAME_MS
        )
        return () => clearInterval(timer)
    }, [moving, slow])
    return (
        <span
            aria-hidden="true"
            className="inline-block w-3 shrink-0 text-center font-mono text-[15px] leading-none"
            style={{ color: warn ? WARN : STAR }}
        >
            {moving ? STAR_FRAMES[frame] : '✱'}
        </span>
    )
}

interface LiveLineProps {
    /** the blocks of the answer this tab streams; null when it streams none */
    blocks: MessageBlock[] | null
    statusMessage?: string
    statusSetAt?: number
    /** epoch ms the turn started: the time counts from here */
    turnStartedAt: number
    /** epoch ms the agent started; null while its computer still starts */
    agentStartedAt?: number | null
    /** epoch ms the model last said that it works, with nothing to show */
    modelAliveAt?: number
    /** what the computer does before the agent starts, when it is known */
    startStep?: string
}

/**
 * The live line at the end of the chat while December works: the breathing star, a sentence
 * with a light moving over it, the time after 3s, and the CLI's slow states. While it thinks,
 * one grey line under it holds the latest thought sentence.
 */
export const LiveLine: React.FC<LiveLineProps> = ({
    blocks,
    statusMessage,
    statusSetAt,
    turnStartedAt,
    agentStartedAt,
    modelAliveAt,
    startStep,
}) => {
    const trackerRef = React.useRef<ActivityTracker | null>(null)
    if (!trackerRef.current) trackerRef.current = new ActivityTracker()

    // a new blocks list is a token, a chunk of output or a tool update
    const mountedAtRef = React.useRef(Date.now())
    const blocksRef = React.useRef(blocks)
    const lastActivityRef = React.useRef(mountedAtRef.current)
    const firstTokenRef = React.useRef(blocks && blocks.length > 0 ? mountedAtRef.current : 0)
    if (blocksRef.current !== blocks) {
        blocksRef.current = blocks
        lastActivityRef.current = Date.now()
        if (!firstTokenRef.current && blocks && blocks.length > 0) {
            firstTokenRef.current = Date.now()
        }
    }
    // a new status from the agent (it names the tool whose input the model writes) is activity too
    const statusSetAtRef = React.useRef(statusSetAt)
    if (statusSetAtRef.current !== statusSetAt) {
        statusSetAtRef.current = statusSetAt
        if (statusSetAt) lastActivityRef.current = Math.max(lastActivityRef.current, statusSetAt)
    }

    // the time, the countdown and the slow states move once a second
    const [, setTick] = React.useState(0)
    React.useEffect(() => {
        const timer = setInterval(() => setTick((value) => value + 1), 1000)
        return () => clearInterval(timer)
    }, [])

    const now = Date.now()
    const view = trackerRef.current.view(
        { blocks, statusMessage, statusSetAt, awaitsAgent: agentStartedAt === null, startStep },
        {
            now,
            turnStartedAt: Math.min(turnStartedAt, now),
            lastActivityAt: lastActivityRef.current,
            firstTokenAt: firstTokenRef.current,
            agentStartedAt: agentStartedAt ?? undefined,
            modelAliveAt,
        }
    )

    return (
        <div data-live-line className="min-w-0 font-sans" role="status" aria-live="polite">
            <div className="flex min-w-0 items-center gap-2 text-[13.5px] leading-[1.6]">
                <BreathingStar warn={view.warn || view.still} still={view.still} slow={view.slow} />
                {view.still ? (
                    <span className="min-w-0 truncate text-[#D6D5D4]">{view.sentence}</span>
                ) : (
                    <span
                        className="live-shimmer min-w-0 truncate"
                        style={
                            view.warn
                                ? ({ '--shimmer-base': WARN } as React.CSSProperties)
                                : undefined
                        }
                    >
                        {view.sentence}…
                    </span>
                )}
                {view.reason && (
                    <span
                        className={cn(
                            'shrink-0 truncate',
                            view.warn ? 'text-[#A09F9D]' : 'text-[#7B7A79]'
                        )}
                    >
                        · {view.reason}
                    </span>
                )}
                {view.meta && (
                    <span
                        className={cn(
                            'shrink-0 font-mono text-[12.5px]',
                            view.warn ? 'text-[#A09F9D]' : 'text-[#7B7A79]'
                        )}
                    >
                        {view.meta}
                    </span>
                )}
            </div>
            {view.thought && (
                <div
                    className={cn(
                        'truncate pl-5 text-[13.5px] leading-[1.6] text-[#8E8D8C]',
                        'select-text'
                    )}
                    title={view.thought}
                >
                    {view.thought}
                </div>
            )}
        </div>
    )
}
