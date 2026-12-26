import React from 'react'

import { version as cliVersion } from '../../../../../../package.json'
import recording from '../lib/cli-card-recording.json'

import { useReducedMotion } from '@/features/chat/lib/useReducedMotion'

// The terminal in the "Try December CLI" card: one turn of the real TUI, played once from the
// start each time the card opens, then it rests on the finished turn. With reduced motion only
// the finished turn shows. Record it again with packages/tui/scripts/cli-card-recording.ts.
// The window is laid out at real size on a 500 px wide stage, which is scaled to the picture.
// Place it inside a panel that has the Tailwind `@container` class.

type Segment = [text: string, color: string | null, background: string | null, bold: 1 | null]
type Row = Segment[]
/** the time from the start in ms, and the rows that changed */
type Frame = [ms: number, changed: Record<string, Row>]

const FRAMES = recording as unknown as Frame[]
const COLUMNS = 66
const STAGE = 500
const STAGE_HEIGHT = 305

/** the rows after the frames from `from` up to `to` are put on top of `rows` */
const applyFrames = (rows: Row[], from: number, to: number): Row[] => {
    const next = [...rows]
    for (const [, changed] of FRAMES.slice(from, to)) {
        for (const [y, row] of Object.entries(changed)) next[Number(y)] = row
    }
    return next
}

const FIRST_ROWS = applyFrames([], 0, 1)
const LAST_ROWS = applyFrames([], 0, FRAMES.length)

// the recording has the version it was made with: show the version of this release
const segmentText = (text: string): string =>
    /^ v\d+\.\d+\.\d+$/.test(text.trimEnd()) ? ` v${cliVersion}` : text

const useRecording = (): Row[] => {
    const isStill = useReducedMotion()
    const [rows, setRows] = React.useState(FIRST_ROWS)

    React.useEffect(() => {
        if (isStill) return
        setRows(FIRST_ROWS)
        const startedAt = performance.now()
        let shown = 1
        let timer: ReturnType<typeof setTimeout>
        const showNext = () => {
            const elapsed = performance.now() - startedAt
            const from = shown
            while (shown < FRAMES.length && FRAMES[shown]![0] <= elapsed) shown++
            const to = shown
            if (to > from) setRows((current) => applyFrames(current, from, to))
            if (to < FRAMES.length) timer = setTimeout(showNext, FRAMES[to]![0] - elapsed)
        }
        timer = setTimeout(showNext, FRAMES[1]?.[0] ?? 0)
        return () => clearTimeout(timer)
    }, [isStill])

    return isStill ? LAST_ROWS : rows
}

export const CliCardTerminal: React.FC = () => {
    const rows = useRecording()

    return (
        <div
            role="img"
            aria-label="December CLI in a terminal: it adds rate limiting to a login route and the tests pass"
            className="absolute left-0 top-0 origin-top-left select-none"
            style={{
                width: STAGE,
                height: STAGE_HEIGHT,
                transform: `scale(tan(atan2(100cqw, ${STAGE}px)))`,
            }}
        >
            {/* taller and wider than the picture, so it runs off the right and bottom edges */}
            <div className="absolute left-[46px] top-[34px] h-[420px] overflow-hidden rounded-[12px] border border-[#3a3a3a] bg-[#18181b] shadow-[0_20px_60px_rgba(15,23,42,0.25)]">
                <div className="flex items-center h-[34px] bg-[#111113] border-b border-[#27272a] px-[14px]">
                    <span className="flex gap-[8px]">
                        <span className="w-[12px] h-[12px] rounded-full bg-[#ff5f57]" />
                        <span className="w-[12px] h-[12px] rounded-full bg-[#febc2e]" />
                        <span className="w-[12px] h-[12px] rounded-full bg-[#28c840]" />
                    </span>
                    <span className="ml-[18px] font-sans text-[12.5px] text-[#a1a1aa]">
                        december · ~/code/december
                    </span>
                </div>
                <div className="px-[4px] py-[8px] font-mono text-[13px] leading-[17px] text-[#E4E4E7]">
                    {rows.map((row, y) => (
                        <p
                            key={y}
                            className="h-[17px] whitespace-pre overflow-hidden"
                            style={{ width: `${COLUMNS}ch` }}
                        >
                            {row.map(([text, color, background, bold], i) => (
                                <span
                                    key={i}
                                    style={{
                                        color: color ?? undefined,
                                        background: background ?? undefined,
                                        fontWeight: bold ? 700 : undefined,
                                    }}
                                >
                                    {segmentText(text)}
                                </span>
                            ))}
                        </p>
                    ))}
                </div>
            </div>
        </div>
    )
}
