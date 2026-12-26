import React from 'react'

import { sessionRunState } from '../lib/runState'

import { Icons } from '@/shared/components/ui/Icons'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { SlidingMark, useSlidingMark } from '@/shared/components/ui/SlidingMark'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { formatRelativeTime } from '@/shared/lib/relativeTime'
import { cn } from '@/shared/lib/utils'

// parts the Sessions and Pull requests pages share, so both lists look the same:
// search box, toolbar, row, status, time, empty, error and loading states.

/** phones: a row goes 10px past the column on each side, so its text and its dots start on
 * the edge of the page title and the search box (A30) */
export const listRowEdgeClass = 'max-md:-mx-2.5'

/** one list row: no box, rounded hover, the same on both pages */
export const listRowClass = `rounded-lg px-2.5 ${listRowEdgeClass} py-2 transition-colors hover:bg-[#191919] active:bg-[#191919] cursor-pointer outline-none focus-visible:bg-[#191919]`

export const ListSearchInput: React.FC<{
    value: string
    onChange: (value: string) => void
    placeholder: string
}> = ({ value, onChange, placeholder }) => (
    <div className="relative w-full md:max-w-[320px]">
        <Icons.Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7B7A79]" />
        <input
            type="text"
            placeholder={placeholder}
            aria-label={placeholder.replace(/\.+$/, '')}
            value={value}
            // the server takes searches of 200 characters at most
            maxLength={200}
            onChange={(e) => onChange(e.target.value)}
            // the / key of the app focuses it (useAppShortcuts); Esc gives the keys back
            data-list-search
            onKeyDown={(e) => {
                if (e.key === 'Escape') e.currentTarget.blur()
            }}
            className="w-full rounded-lg border border-[#282828] bg-[#202020] py-1.5 pl-9 pr-4 text-[13px] max-md:text-[16px] text-[#D6D5C9] transition-colors placeholder:text-[#949494] hover:bg-[#282828] focus:border-[#5A5A5A] focus:bg-[#202020] focus:outline-none"
        />
    </div>
)

/** search first; filters and the rest follow it on desktop and get their own line on phones */
export const ListToolbar: React.FC<{ search: React.ReactNode; children: React.ReactNode }> = ({
    search,
    children,
}) => (
    <div className="relative z-10 mb-4 flex w-full flex-col gap-2 md:flex-row md:items-center">
        {search}
        <div className="flex items-center gap-2 md:contents">{children}</div>
    </div>
)

/** the tray of the one segment control (K2): Sessions, Pull requests, settings, Connections */
export const switchTrayClass =
    'relative flex items-center gap-1 bg-[#1a1a1a] p-0.5 rounded-lg border border-[#282828] shrink-0 select-none'

/** the grey of the chosen side. the sliding mark of the control has the same look (A5) */
const switchMarkClass = 'rounded-md bg-[#282828] shadow-sm'

/**
 * one side of the one segment control (K2), inside switchTrayClass. `hasMark`: a sliding
 * mark carries the grey, so the chosen side has none of its own
 */
export const switchSideClass = (active: boolean, hasMark = false) =>
    cn(
        'relative flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium rounded-md transition-colors cursor-pointer',
        active
            ? cn('text-white', !hasMark && 'bg-[#282828] shadow-sm')
            : 'text-[#8F8E8D] hover:text-[#D6D5C9]'
    )

/** the All | Running and All | Open switch next to search: a green dot, a word and a count */
export const ListSwitch: React.FC<{
    /** the word of the second side: "Running", "Open" */
    onLabel: string
    isOn: boolean
    onChange: (isOn: boolean) => void
    count?: number
}> = ({ onLabel, isOn, onChange, count }) => {
    // A5: the grey mark slides between the two sides
    const trayRef = React.useRef<HTMLDivElement | null>(null)
    const mark = useSlidingMark(trayRef)
    const hasMark = mark.mark !== null
    return (
        <div ref={trayRef} className={switchTrayClass}>
            <SlidingMark {...mark} className={switchMarkClass} />
            <button
                type="button"
                aria-pressed={!isOn}
                data-mark-on={!isOn ? '' : undefined}
                onClick={() => onChange(false)}
                className={switchSideClass(!isOn, hasMark)}
            >
                All
            </button>
            <button
                type="button"
                aria-pressed={isOn}
                data-mark-on={isOn ? '' : undefined}
                onClick={() => onChange(true)}
                className={switchSideClass(isOn, hasMark)}
            >
                <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80]" />
                <span>{onLabel}</span>
                {count !== undefined && count > 0 && (
                    <span
                        className={cn(
                            'text-[11.5px] tabular-nums',
                            isOn ? 'text-[#949494]' : 'text-[#6B6A69]'
                        )}
                    >
                        {count}
                    </span>
                )}
            </button>
        </div>
    )
}

const RUN_MARKS = {
    running: { dot: 'bg-[#4ADE80]', label: 'Running' },
    starting: { dot: 'bg-[#E5B567]', label: 'Starting' },
    computer: { dot: 'bg-[#6B6A69]', label: 'Computer on' },
} as const

/**
 * The run state of a session (R1): "Needs answer", or a dot and "Running" / "Starting", or a
 * grey "Computer on" when the agent does not work and the computer is still on. Needs
 * answer wins over running. Nothing for an idle session. Every list, sheet and modal shows it
 * the same way.
 */
export const RunStatus: React.FC<{
    vmStatus?: string | null
    needsAnswer?: boolean | null
    sandboxStatus?: string | null
    className?: string
}> = ({ vmStatus, needsAnswer, sandboxStatus, className }) => {
    const state = sessionRunState({ vmStatus, needsAnswer, sandboxStatus })
    if (!state) return null
    if (state === 'needs-answer') {
        return (
            <span
                className={cn(
                    'inline-flex items-center shrink-0 text-[12px] whitespace-nowrap',
                    className,
                    // the colour stays with the word, over a meta grey in className
                    'text-[#E5B567]'
                )}
            >
                Needs answer
            </span>
        )
    }
    const mark = RUN_MARKS[state]
    return (
        <span
            className={cn(
                'inline-flex items-center gap-1.5 shrink-0 text-[12px] text-[#949494] whitespace-nowrap',
                className
            )}
        >
            <span className={cn('w-1.5 h-1.5 rounded-full', mark.dot)} />
            {mark.label}
        </span>
    )
}

const fullDate = (iso: string) => {
    const d = new Date(iso)
    if (isNaN(d.getTime())) return ''
    return d.toLocaleString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
    })
}

/** "4m ago", with the full date on hover. tooltipPortal: inside a scroll box, so the
 * tooltip of the first row is not cut off */
export const RelativeTime: React.FC<{ iso: string; label?: string; tooltipPortal?: boolean }> = ({
    iso,
    label,
    tooltipPortal,
}) => {
    const full = fullDate(iso)
    const text = <span className="whitespace-nowrap">{formatRelativeTime(iso)}</span>
    if (!full) return text
    return (
        <Tooltip
            position="top"
            content={label ? `${label} ${full}` : full}
            usePortal={tooltipPortal}
        >
            {text}
        </Tooltip>
    )
}

/** grey dot between parts of a meta line */
export const MetaDot: React.FC = () => <span className="text-[#4A4A4A]">·</span>

// the drawings of the empty states: one hand-drawn line drawing for each case (review picks
// D1, then NS3, NP1, GH4, NR2, CL1 and size SZ2). the lines are plain paths in a 128 x 112
// box; a small displacement filter gives the hand-drawn look. no decoration marks. a
// drawing is for a page or tab with nothing in it: a state of the computer (starting,
// paused, reconnecting) has none.

export type ListArtKind =
    | 'sessions'
    | 'pullRequests'
    | 'connect'
    | 'noResults'
    | 'loadError'
    | 'inbox'
    | 'usage'
    | 'repositories'
    | 'notFound'
    | 'sessionNotFound'
    | 'crash'
    | 'secrets'
    | 'keys'
    | 'sandbox'
    | 'payments'
    | 'memory'
    | 'skills'
    | 'mcps'
    | 'changes'
    | 'terminal'
    | 'artifacts'
    | 'editor'
    | 'paused'
    | 'commands'

const circlePath = (cx: number, cy: number, r: number) =>
    `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`

const roundRectPath = (x: number, y: number, w: number, h: number, r: number) =>
    `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}` +
    `h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}Z`

interface ListArtShapes {
    /** drawn as strokes */
    lines: string[]
    /** small filled shapes, like the buttons of a window */
    dots?: string[]
    /** drawn as dashed strokes, for something that is not there yet */
    dashed?: string[]
    /** lines that cut through what is behind them: a gap in the page colour, then the line */
    cuts?: string[]
}

const LIST_ART: Record<ListArtKind, ListArtShapes> = {
    // no sessions yet: two chat bubbles, a message and a reply being typed
    sessions: {
        lines: [
            'M20 12H72a10 10 0 0 1 10 10V40a10 10 0 0 1-10 10H38L22 64l2-14H20A10 10 0 0 1 10 40V22A10 10 0 0 1 20 12Z',
            'M24 26h44',
            'M24 37h26',
            'M58 56h50a10 10 0 0 1 10 10v20a10 10 0 0 1-10 10h-2l2 12-16-12H58a10 10 0 0 1-10-10V66a10 10 0 0 1 10-10Z',
        ],
        dots: [circlePath(68, 76, 2.4), circlePath(83, 76, 2.4), circlePath(98, 76, 2.4)],
    },
    // no pull requests yet: the pull request mark
    pullRequests: {
        lines: [
            'M34 36V76',
            'M94 38v12q0 16-16 16H54',
            'M64 56l-10 10 10 10',
            circlePath(34, 24, 11),
            circlePath(34, 88, 11),
            circlePath(94, 26, 11),
        ],
    },
    // GitHub is not connected: a loose cable with its plug
    connect: {
        lines: ['M8 40q4 44 28 30t26 0', roundRectPath(62, 54, 34, 32, 8), 'M96 62h14M96 78h14'],
    },
    // search or a filter gives nothing: a magnifier over a list
    noResults: {
        lines: [
            'M10 24h70',
            'M10 44h44',
            'M10 64h34',
            'M10 84h44',
            circlePath(84, 58, 26),
            'M103 77l19 19',
        ],
    },
    // connected, but no repositories (review S6-B): a folder with a branch in it, for any host
    repositories: {
        lines: [
            'M12 30a8 8 0 0 1 8-8h22l10 12h56a8 8 0 0 1 8 8v44a8 8 0 0 1-8 8H20a8 8 0 0 1-8-8Z',
            circlePath(48, 52, 5.5),
            circlePath(48, 82, 5.5),
            circlePath(80, 56, 5.5),
            'M48 57.5v19',
            'M80 61.5c0 12-32 4-32 15',
        ],
    },
    // an empty inbox (D1): an inbox tray with nothing in it
    inbox: {
        lines: [
            'M14 62L32 22H96L114 62V92a10 10 0 0 1-10 10H24a10 10 0 0 1-10-10Z',
            'M14 62H44q3 16 20 16t20-16H114',
        ],
    },
    // no usage yet: a chart with its line flat on the floor, and a dashed line for the
    // usage it could show
    usage: {
        lines: ['M14 12V96H118', 'M28 80H104'],
        dashed: ['M28 66L50 48 70 56 104 20'],
        dots: [circlePath(104, 80, 3.6)],
    },
    // page not found (N5): a paper plane that flew off on a dashed loop
    notFound: {
        lines: ['M118 14L62 36 84 46Z', 'M118 14L96 64 84 46'],
        dashed: ['M8 98C28 106 48 94 40 78C34 66 18 74 26 86C34 98 62 84 74 52'],
    },
    // session not found (S2): the two chat bubbles of "No sessions yet", dashed, as if gone
    sessionNotFound: {
        lines: [],
        dashed: [
            'M20 12H72a10 10 0 0 1 10 10V40a10 10 0 0 1-10 10H38L22 64l2-14H20A10 10 0 0 1 10 40V22A10 10 0 0 1 20 12Z',
            'M58 56h50a10 10 0 0 1 10 10v20a10 10 0 0 1-10 10h-2l2 12-16-12H58a10 10 0 0 1-10-10V66a10 10 0 0 1 10-10Z',
        ],
    },
    // the app or a part of it crashed (E4): a pencil snapped in two
    crash: {
        lines: [
            'M8.6 79.9L52.3 55.6L54 62L57 60L59.1 67.8L15.4 92.1Z',
            'M17.3 75L24.1 87.2',
            'M61 50.7L99.5 29.4L120.4 25.7L106.3 41.6L67.8 62.9L63 56L65 53Z',
            'M99.5 29.4L106.3 41.6',
            'M56 76l3 6',
            'M66 72l6 2',
        ],
    },
    // settings, no secrets yet (review S2-B): a closed padlock, the icon of the page
    secrets: {
        lines: [
            roundRectPath(30, 48, 68, 52, 11),
            'M45 48V36a19 19 0 0 1 38 0V48',
            circlePath(64, 69, 5.5),
            'M64 74.5v10',
        ],
    },
    // settings, no API keys yet (review S1-B): a key, drawn as an outline at a tilt
    keys: {
        lines: [
            circlePath(38, 72, 20),
            circlePath(31, 76, 6),
            'M53.3 58.5L112.2 24.5L116.2 31.5L109.3 35.5L113.8 43.3L106.9 47.3L102.4 39.5L95.4 43.5L98.4 48.7L93.2 51.7L90.2 46.5L57.3 65.5',
        ],
    },
    // settings, no computer runs now (computer settings review D1-D): a laptop asleep, with
    // a moon on its screen
    sandbox: {
        lines: [
            'M30 22h68a7 7 0 0 1 7 7v45H23V29a7 7 0 0 1 7-7Z',
            'M23 74L10 90a3 3 0 0 0 3 5H115a3 3 0 0 0 3-5L105 74',
            'M52 88h24',
            'M70 35a13 13 0 1 0 9 21a15 15 0 0 1-9-21Z',
        ],
    },
    // settings, no payments yet (review S4-B): a receipt with a label and an amount on each
    // row, and a total that is not there yet
    payments: {
        lines: [
            'M30 8H98V102L86.7 94 75.3 102 64 94 52.7 102 41.3 94 30 102Z',
            'M43 27h24',
            'M77 27h8',
            'M43 41h17',
            'M77 41h8',
            'M43 56h42',
            'M43 72h13',
        ],
        dashed: ['M66 72h19'],
    },
    // connections, no memories yet (D10-A, review S9-B): a sticky note, its last line not
    // written yet
    memory: {
        lines: ['M20 16H108V78L84 102H20Z', 'M108 78H84V102', 'M36 40h56', 'M36 55h40'],
        dashed: ['M36 70h26'],
    },
    // connections, no skills yet (D11-C, review S7-B): an open book, the left page written
    // and the right page not yet
    skills: {
        lines: [
            'M64 28C50 18 28 18 12 22V96c16-4 38-4 52 6c14-10 36-10 52-6V22c-16-4-38-4-52 6Z',
            'M64 28V102',
            'M24 40c9-2 19-1 28 3',
            'M24 55c9-2 19-1 28 3',
            'M24 70c7-1.5 13-1 19 1',
        ],
        dashed: ['M76 43c9-4 19-5 28-3', 'M76 58c9-4 19-5 28-3'],
    },
    // connections, no MCPs yet (D12-B, review S8-B): a server rack, its third server not
    // there yet
    mcps: {
        lines: [
            roundRectPath(22, 12, 84, 26, 6),
            roundRectPath(22, 43, 84, 26, 6),
            'M56 25h36',
            'M56 56h36',
        ],
        dots: [circlePath(36, 25, 3.4), circlePath(36, 56, 3.4)],
        dashed: [roundRectPath(22, 74, 84, 26, 6)],
    },
    // the workspace (review D1-B): no changes yet, a page with its last lines not written yet
    changes: {
        lines: [roundRectPath(28, 6, 72, 98, 8), 'M42 28h44', 'M42 44h30'],
        dashed: ['M42 62h40', 'M42 78h24'],
    },
    // the workspace (D2-A): no sandbox for the terminal, a window with a prompt
    terminal: {
        lines: [roundRectPath(10, 18, 108, 76, 10), 'M10 36h108', 'M28 54l10 8-10 8'],
        dots: [circlePath(22, 27, 2.4), circlePath(32, 27, 2.4), circlePath(42, 27, 2.4)],
        dashed: ['M46 72h22'],
    },
    // no artifacts yet: a framed picture (hills and a sun) on a page behind it
    artifacts: {
        lines: [
            'M28 26v-4a8 8 0 0 1 8-8h70a8 8 0 0 1 8 8v54a8 8 0 0 1-8 8h-4',
            roundRectPath(14, 26, 88, 72, 8),
            'M24 88l22-26 16 18 10-11 21 19',
            circlePath(78, 46, 6),
        ],
    },
    // the Editor with no file open (L2-B): a code window, its last line not written yet
    editor: {
        lines: [roundRectPath(10, 18, 108, 76, 10), 'M10 36h108', 'M24 52h40', 'M34 64h52'],
        dots: [circlePath(22, 27, 2.4), circlePath(32, 27, 2.4), circlePath(42, 27, 2.4)],
        dashed: ['M34 78h34'],
    },
    // Editor and Terminal of a paused computer: the code window asleep, with the moon of the
    // laptop in Computer settings
    paused: {
        lines: [
            roundRectPath(10, 18, 108, 76, 10),
            'M10 36h108',
            'M24 52h26',
            'M32 64h30',
            'M32 76h20',
            'M94 51a13 13 0 1 0 9 21a15 15 0 0 1-9-21Z',
        ],
        dots: [circlePath(22, 27, 2.4), circlePath(32, 27, 2.4), circlePath(42, 27, 2.4)],
    },
    // the agent ran no commands yet (D6): a terminal window with its lines not written
    commands: {
        lines: [roundRectPath(10, 18, 108, 76, 10), 'M10 36h108'],
        dots: [circlePath(22, 27, 2.4), circlePath(32, 27, 2.4), circlePath(42, 27, 2.4)],
        dashed: ['M24 52h60', 'M24 66h44', 'M24 80h70'],
    },
    // the list could not load: a cloud with a line through it
    loadError: {
        lines: ['M36 88a21 21 0 0 1-2-42a28 28 0 0 1 54-6a23 23 0 0 1 4 48Z'],
        cuts: ['M22 102L106 12'],
    },
}

/** the drawing is shown 160 px wide. the line stays 2.4 px on screen at that size */
const LIST_ART_STROKE = (2.4 * 128) / 160

/**
 * strokePx and widthPx: a smaller drawing (the inbox) keeps a line that reads at its size.
 * Left out, the line is 2.4 px at 160 px wide, as on the list pages.
 */
export const ListArt: React.FC<{
    kind: ListArtKind
    strokePx?: number
    widthPx?: number
}> = ({ kind, strokePx, widthPx }) => {
    // useId can hold characters that do not work inside url(#...)
    const filterId = `list-art-${React.useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
    const art = LIST_ART[kind]
    const stroke = strokePx && widthPx ? (strokePx * 128) / widthPx : LIST_ART_STROKE
    return (
        <svg
            viewBox="0 0 128 112"
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-full w-full"
            data-art={kind}
            aria-hidden="true"
        >
            <defs>
                <filter id={filterId} x="-8%" y="-8%" width="116%" height="116%">
                    <feTurbulence
                        type="fractalNoise"
                        baseFrequency="0.045"
                        numOctaves="2"
                        seed="7"
                        result="noise"
                    />
                    <feDisplacementMap
                        in="SourceGraphic"
                        in2="noise"
                        scale="3.4"
                        xChannelSelector="R"
                        yChannelSelector="G"
                    />
                </filter>
            </defs>
            <g filter={`url(#${filterId})`}>
                {art.lines.map((d) => (
                    <path key={d} d={d} />
                ))}
                {art.dashed?.map((d) => (
                    <path key={d} d={d} strokeDasharray="5 6" />
                ))}
                {art.dots?.map((d) => (
                    <path key={d} d={d} fill="currentColor" stroke="none" />
                ))}
                {art.cuts?.map((d) => (
                    <React.Fragment key={d}>
                        <path
                            d={d}
                            stroke="var(--color-background, #141414)"
                            strokeWidth={stroke * 4.5}
                        />
                        <path d={d} />
                    </React.Fragment>
                ))}
            </g>
        </svg>
    )
}

/** empty list, no results, not connected: the drawing, one title, then an optional button */
export const ListEmptyState: React.FC<{
    title: React.ReactNode
    art?: ListArtKind
    children?: React.ReactNode
}> = ({ title, art = 'sessions', children }) => (
    <div className="flex min-h-[360px] flex-col items-center justify-center px-6 py-16 text-center">
        <div className="mb-5 h-[140px] w-40 max-w-full text-[#8A8987]">
            <ListArt kind={art} />
        </div>
        {/* A20: a title that wraps leaves no word alone on its last line */}
        <h2 className="text-[17px] font-medium text-[#D6D5C9] text-balance">{title}</h2>
        {/* A37: the place of the button is kept when there is none (28px, the height of the
        button), so the drawing and the title of every empty list are at one height */}
        <div className="mt-4 flex min-h-7 flex-col items-center gap-3">{children}</div>
    </div>
)

/** the small outline button under an empty or error state. 28px high (an 18px line), the
 * same as the outline buttons of Settings and Connections (A45) */
export const listActionButtonClass =
    'btn-press rounded-lg border border-[#383736] px-3 py-1 text-[12.5px] leading-[18px] font-medium text-[#D6D5C9] transition-colors hover:bg-[#242323] cursor-pointer'

/** the list could not load: the same box as the empty list, with Try again */
export const ListErrorState: React.FC<{
    message: string
    onRetry: () => void
}> = ({ message, onRetry }) => (
    <ListEmptyState title={message} art="loadError">
        <button type="button" onClick={onRetry} className={listActionButtonClass}>
            Try again
        </button>
    </ListEmptyState>
)

// title and meta widths in px, close to real titles ("Fix flaky checkout test" is about
// 150px) and meta lines ("storefront · main · 6m ago" is about 160px). long bars read as a
// different screen when the rows replace them
const SKELETON_TITLE_WIDTHS = [148, 182, 124, 166, 204, 136, 172]
const SKELETON_META_WIDTHS = [156, 112, 168, 128, 150, 120, 140]

const skeletonTitleBar = (index: number) => (
    <Skeleton
        className="h-3.5 max-w-full bg-white/[0.04] rounded"
        style={{ width: SKELETON_TITLE_WIDTHS[index % SKELETON_TITLE_WIDTHS.length] }}
    />
)
const skeletonMetaBar = (index: number) => (
    <Skeleton
        className="h-2.5 max-w-full bg-white/[0.025] rounded"
        style={{ width: SKELETON_META_WIDTHS[index % SKELETON_META_WIDTHS.length] }}
    />
)
/** the state pill of a pull request row (Open, Merged): 44 by 18.5 */
const skeletonPill = <Skeleton className="h-[18.5px] w-11 shrink-0 bg-white/[0.03] rounded-md" />

/**
 * loading rows in the same shape as the real rows, so nothing moves or changes size when
 * the rows arrive:
 * - desktop: 57px rows (8px padding, a 21px title line, 2px, an 18px meta line). with
 *   `pill`, the state pill sits where the Pull requests rows have it: left of the hidden
 *   host link (24px) and ⋯ (32px)
 * - phones: 66.5px rows (8px padding, a 28px title line with ⋯, 4px, an 18.5px meta line
 *   with the pill), 8px apart, like the real phone rows
 * the rows fade in after 200ms: a list that loads faster never shows them, so they do not
 * flash for a frame or two before the real rows
 * `more` (review M1): the rows under the last real row while the next page loads. the list
 * around them has the bottom space
 */
export const ListRowsSkeleton: React.FC<{ rows?: number; pill?: boolean; more?: boolean }> = ({
    rows = 7,
    pill = false,
    more = false,
}) => (
    <div
        data-testid={more ? 'list-more-rows' : undefined}
        className={cn('flex flex-col gap-2 md:gap-1 animate-skeleton-in', !more && 'pb-4')}
        aria-busy="true"
        aria-label={more ? 'Loading more' : 'Loading'}
    >
        {Array.from({ length: rows }, (_, index) => (
            <div
                key={index}
                data-skeleton-row
                className={cn('rounded-lg px-2.5', listRowEdgeClass)}
            >
                {/* phones */}
                <div className="md:hidden flex flex-col gap-1 py-2">
                    <div className="flex h-7 items-center">{skeletonTitleBar(index)}</div>
                    <div className="flex h-[18.5px] items-center justify-between gap-2">
                        {skeletonMetaBar(index)}
                        {pill && skeletonPill}
                    </div>
                </div>
                {/* desktop */}
                <div className="hidden md:flex items-center gap-3 py-2">
                    <div className="flex flex-1 flex-col gap-0.5 min-w-0">
                        <div className="flex h-[21px] items-center">{skeletonTitleBar(index)}</div>
                        <div className="flex h-[18px] items-center">{skeletonMetaBar(index)}</div>
                    </div>
                    {pill && (
                        <>
                            {skeletonPill}
                            <div className="w-6 shrink-0" />
                            <div className="w-8 shrink-0" />
                        </>
                    )}
                </div>
            </div>
        ))}
    </div>
)
