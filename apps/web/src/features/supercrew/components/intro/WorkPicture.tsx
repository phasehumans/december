import React from 'react'

import {
    ROLE_OF,
    WORK_BOXES,
    WORK_HOLD_MS,
    WORK_VERBS,
    formatClock,
    type WorkStep,
} from '../../lib/intro'

import { CrewSprite } from './CrewSprite'
import { PictureWindow, Stage, WindowHeader } from './Stage'

import { cn } from '@/shared/lib/utils'

// K1-K6: three crew members working at once, each box played like a live session. a step runs with
// a blue dot and the chat's live shimmer, then turns grey and past tense; edits count up; output
// drops in under its command; the header clock ticks until the box is done. after a pause the rows
// fade and the scene starts again. reduced motion shows the finished boxes and nothing moves.

type Row =
    | { id: number; kind: 'step'; step: WorkStep; live: boolean }
    | { id: number; kind: 'out'; lines: NonNullable<WorkStep['output']> }

interface BoxState {
    rows: Row[]
    seconds: number
    done: boolean
}

const finishedBox = (index: number): BoxState => {
    const box = WORK_BOXES[index]
    const rows: Row[] = []
    box.steps.forEach((step, i) => {
        rows.push({ id: i * 2, kind: 'step', step, live: false })
        if (step.output) rows.push({ id: i * 2 + 1, kind: 'out', lines: step.output })
    })
    return { rows, seconds: box.startSeconds, done: true }
}

const prefersReducedMotion = () =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

const useWorkScene = (reduced: boolean) => {
    const [boxes, setBoxes] = React.useState<BoxState[]>(() =>
        WORK_BOXES.map((box, i) =>
            reduced ? finishedBox(i) : { rows: [], seconds: box.startSeconds, done: false }
        )
    )
    const [fading, setFading] = React.useState(false)

    React.useEffect(() => {
        if (reduced) return
        let alive = true
        let nextId = 0
        const timers = new Set<number>()
        const intervals = new Set<number>()
        const wait = (ms: number) =>
            new Promise<void>((resolve) => {
                const t = window.setTimeout(() => {
                    timers.delete(t)
                    resolve()
                }, ms)
                timers.add(t)
            })
        const update = (index: number, fn: (box: BoxState) => BoxState) =>
            setBoxes((prev) => prev.map((box, j) => (j === index ? fn(box) : box)))

        const runBox = async (index: number) => {
            const box = WORK_BOXES[index]
            update(index, () => ({ rows: [], seconds: box.startSeconds, done: false }))
            const tick = window.setInterval(() => {
                if (alive) update(index, (b) => ({ ...b, seconds: b.seconds + 1 }))
            }, 1000)
            intervals.add(tick)
            await wait(box.delayMs)
            for (const step of box.steps) {
                if (!alive) return
                const id = nextId++
                update(index, (b) => ({
                    ...b,
                    rows: [...b.rows, { id, kind: 'step', step, live: true }],
                }))
                await wait(step.ms)
                if (!alive) return
                update(index, (b) => ({
                    ...b,
                    rows: b.rows.map((r) => (r.id === id ? { ...r, live: false } : r)),
                }))
                const output = step.output
                if (output) {
                    await wait(120)
                    if (!alive) return
                    const outId = nextId++
                    update(index, (b) => ({
                        ...b,
                        rows: [...b.rows, { id: outId, kind: 'out', lines: output }],
                    }))
                }
                await wait(260)
            }
            window.clearInterval(tick)
            intervals.delete(tick)
            update(index, (b) => ({ ...b, done: true }))
        }

        const cycle = async () => {
            while (alive) {
                setFading(false)
                await Promise.all(WORK_BOXES.map((_, i) => runBox(i)))
                if (!alive) return
                await wait(WORK_HOLD_MS)
                if (!alive) return
                setFading(true)
                await wait(500)
            }
        }
        void cycle()

        return () => {
            alive = false
            timers.forEach((t) => window.clearTimeout(t))
            intervals.forEach((t) => window.clearInterval(t))
        }
    }, [reduced])

    return { boxes, fading }
}

/** +24 counts up from zero when an edit lands */
const CountUp: React.FC<{ value: number; sign: '+' | '-'; reduced: boolean }> = ({
    value,
    sign,
    reduced,
}) => {
    const [shown, setShown] = React.useState(reduced ? value : 0)
    React.useEffect(() => {
        if (reduced) return
        const start = performance.now()
        let frame = 0
        const step = (now: number) => {
            const k = Math.min(1, (now - start) / 420)
            setShown(Math.round(value * k))
            if (k < 1) frame = requestAnimationFrame(step)
        }
        frame = requestAnimationFrame(step)
        return () => cancelAnimationFrame(frame)
    }, [value, reduced])
    return (
        <span className={sign === '+' ? 'text-[#4ADE80]' : 'text-[#F87171]'}>
            {sign}
            {shown}
        </span>
    )
}

const StepLine: React.FC<{ step: WorkStep; live: boolean; reduced: boolean }> = ({
    step,
    live,
    reduced,
}) => {
    const [liveVerb, doneVerb] = WORK_VERBS[step.kind]
    const isResult = step.kind === 'pr' || step.kind === 'push' || step.kind === 'note'
    const target = step.mono ? (
        <code className="font-mono text-[11px] text-[#A1A09F]">{step.target}</code>
    ) : (
        <span className={cn('truncate', isResult && !live ? 'text-[#EDEDED]' : 'text-[#D6D5D4]')}>
            {step.target}
        </span>
    )
    return (
        <div className="flex min-w-0 items-center gap-[7px] whitespace-nowrap text-[12px] leading-[1.75] text-[#8E8D8C]">
            <span
                className={cn(
                    'h-1.5 w-1.5 shrink-0 rounded-full',
                    live ? 'bg-[#87B2F4] animate-pulse motion-reduce:animate-none' : 'bg-[#5E5D5C]'
                )}
            />
            {live ? (
                <span className="live-shimmer">{liveVerb}</span>
            ) : (
                doneVerb && <span>{doneVerb}</span>
            )}
            {target}
            {!live && step.added ? <CountUp value={step.added} sign="+" reduced={reduced} /> : null}
            {!live && step.removed ? (
                <CountUp value={step.removed} sign="-" reduced={reduced} />
            ) : null}
        </div>
    )
}

const Output: React.FC<{ lines: NonNullable<WorkStep['output']> }> = ({ lines }) => (
    <div className="my-[3px] ml-[13px] whitespace-pre rounded-[7px] border border-[#222225] bg-[#101010] px-2 py-1.5 font-mono text-[10.5px] leading-[1.5] text-[#A1A09F]">
        {lines.map(([mark, text], i) => (
            <div key={i}>
                {mark === 'ok' && <span className="text-[#4ADE80]">✓ </span>}
                {mark === 'fail' && <span className="text-[#F87171]">✗ </span>}
                {text}
            </div>
        ))}
    </div>
)

const BODY_MASK = 'linear-gradient(transparent, #000 26px)'

/** rows fill from the top; once the box is full they slide up so the newest row stays in view */
const BoxRows: React.FC<{ rows: Row[]; fading: boolean; reduced: boolean; height: number }> = ({
    rows,
    fading,
    reduced,
    height,
}) => {
    const outerRef = React.useRef<HTMLDivElement | null>(null)
    const innerRef = React.useRef<HTMLDivElement | null>(null)
    const [shift, setShift] = React.useState(0)

    React.useLayoutEffect(() => {
        const outer = outerRef.current
        const inner = innerRef.current
        if (!outer || !inner) return
        setShift(Math.max(0, inner.offsetHeight - (outer.clientHeight - 16)))
    }, [rows])

    return (
        <div
            ref={outerRef}
            className="relative overflow-hidden"
            style={{ height, WebkitMaskImage: BODY_MASK, maskImage: BODY_MASK }}
        >
            <div
                ref={innerRef}
                className={cn(
                    'absolute inset-x-2.5 top-2 flex flex-col gap-px transition-[transform,opacity] ease-[cubic-bezier(.2,.7,.2,1)] motion-reduce:transition-none',
                    fading ? 'opacity-0 duration-[450ms]' : 'opacity-100 duration-[380ms]'
                )}
                style={{ transform: shift ? `translateY(${-shift}px)` : undefined }}
            >
                {rows.map((row) => (
                    <div key={row.id} className={cn('min-w-0', !reduced && 'animate-chat-rise')}>
                        {row.kind === 'step' ? (
                            <StepLine step={row.step} live={row.live} reduced={reduced} />
                        ) : (
                            <Output lines={row.lines} />
                        )}
                    </div>
                ))}
            </div>
        </div>
    )
}

// desktop: three equal boxes in a row. phones: the three boxes one under the other, as wide as the
// screen, each with a shorter body, so the text keeps its size
const PHONE_WIDTH = 370
const PHONE_BOX_BODY = 104
const PHONE_BOX_GAP = 10
const PHONE_BOX_HEIGHT = 32 + PHONE_BOX_BODY + 2

export const WorkPicture: React.FC<{ isPhone: boolean }> = ({ isPhone }) => {
    const [reduced] = React.useState(prefersReducedMotion)
    const { boxes, fading } = useWorkScene(reduced)

    return (
        <Stage
            width={isPhone ? PHONE_WIDTH : 600}
            height={isPhone ? WORK_BOXES.length * (PHONE_BOX_HEIGHT + PHONE_BOX_GAP) : 300}
        >
            {WORK_BOXES.map((box, i) => {
                const state = boxes[i]
                const place = isPhone
                    ? { left: 10, right: 10, top: i * (PHONE_BOX_HEIGHT + PHONE_BOX_GAP) }
                    : { left: 14 + i * 194, top: 42, width: 184 }
                return (
                    <PictureWindow key={box.name} style={place}>
                        <WindowHeader>
                            <CrewSprite role={ROLE_OF[box.name]} className="h-5 w-[18px]" />
                            {box.name}
                            <span className="ml-auto flex items-center gap-[5px] text-[11.5px] font-normal tabular-nums text-[#5E5D5C]">
                                {state.done ? (
                                    'Done'
                                ) : (
                                    <>
                                        <span className="h-[5px] w-[5px] rounded-full bg-[#87B2F4] animate-pulse motion-reduce:animate-none" />
                                        {formatClock(state.seconds)}
                                    </>
                                )}
                            </span>
                        </WindowHeader>
                        <BoxRows
                            rows={state.rows}
                            fading={fading}
                            reduced={reduced}
                            height={isPhone ? PHONE_BOX_BODY : 186}
                        />
                    </PictureWindow>
                )
            })}
        </Stage>
    )
}
