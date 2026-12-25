import React from 'react'

import { PlanChecklist } from './PlanChecklist'

import type { PlanItem } from '@/features/chat/lib/agentPlan'
import type { MessageBlock } from '@/features/chat/types'

import { planProgress } from '@/features/chat/lib/agentPlan'
import {
    agentRole,
    classifyTool,
    commandTextOf,
    exploreKind,
    exploreTarget,
    fileNameOf,
    humanizeToolName,
    parseToolInput,
    sharedFileNameOf,
    stepFailed,
    webQuery,
    type CommandBlock,
    type FileChange,
} from '@/features/chat/lib/toolSteps'
import {
    requestWorkspaceArtifact,
    requestWorkspaceChanges,
} from '@/features/preview/lib/workspaceTabRequest'
import { cn } from '@/shared/lib/utils'

/**
 * The quiet rows of the agent's steps: a small dot carrying the state (grey done, red
 * failed, blue live), a grey verb and the target. Mono only for commands and searches.
 */

type StepState = 'done' | 'failed' | 'live'

const stateOf = (block: CommandBlock): StepState =>
    block.status === 'running' ? 'live' : stepFailed(block) ? 'failed' : 'done'

const StepDot: React.FC<{ state: StepState }> = ({ state }) => (
    <span
        aria-hidden="true"
        data-step-state={state}
        // a live dot is plain blue (no ring, no pulse), and fades to its end colour in 300 ms
        className={cn(
            'h-[6px] w-[6px] shrink-0 rounded-full transition-colors duration-300 motion-reduce:transition-none',
            state === 'live' && 'bg-[#87B2F4]',
            state === 'failed' && 'bg-[#F87171]',
            state === 'done' && 'bg-[#5E5D5C]'
        )}
    />
)

// on phones a row is at least 32px tall, so a fold row is easy to tap
export const ROW =
    'group flex w-full min-w-0 items-center gap-[7px] py-[1px] text-left text-[13.5px] leading-[1.6] text-[#8E8D8C] font-sans whitespace-nowrap max-md:min-h-8'

/** the chevron after a fold row's words: on hover while closed, always while open */
export const TrailingChevron: React.FC<{ open: boolean; always?: boolean }> = ({
    open,
    always,
}) => (
    <span
        aria-hidden="true"
        className={cn(
            'inline-block shrink-0 text-[12px] leading-none text-[#5E5D5C] transition-[transform,opacity] duration-150 ease-out motion-reduce:transition-none',
            open && 'rotate-90',
            open || always
                ? 'opacity-100'
                : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100'
        )}
    >
        ›
    </span>
)

/**
 * A fold that opens and closes over 200ms (height and fade). Its content mounts on the
 * first open and leaves a moment after a close, once the motion is over.
 */
export const Collapse: React.FC<{ open: boolean; children: React.ReactNode }> = ({
    open,
    children,
}) => {
    const [mounted, setMounted] = React.useState(open)
    if (open && !mounted) setMounted(true)
    const ref = React.useRef<HTMLDivElement | null>(null)
    React.useEffect(() => {
        // a closed fold takes no focus or clicks (React 18 has no inert prop)
        ref.current?.toggleAttribute('inert', !open)
        if (open) return
        const timer = setTimeout(() => setMounted(false), 220)
        return () => clearTimeout(timer)
    }, [open])
    return (
        <div
            ref={ref}
            data-collapse={open ? 'open' : 'closed'}
            className={cn(
                'grid min-w-0 transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none',
                open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
            )}
        >
            <div className="min-h-0 min-w-0 overflow-hidden">{mounted && children}</div>
        </div>
    )
}

// open folds indent their rows with no vertical line beside them
const useRailClass = () => 'ml-[2px] pl-[13px]'

interface StepRowProps {
    state: StepState
    verb: string
    target?: string
    /** the target is a command or a search: mono */
    mono?: boolean
    title?: string
    counts?: { added: number; removed: number; showRemoved: boolean; showAdded: boolean }
    onClick?: () => void
    expanded?: boolean
    /** a chevron after the words (an Explored group) */
    chevron?: boolean
    /** grey words after the target: "3 times, 2 failed" */
    note?: string
}

const StepRow: React.FC<StepRowProps> = ({
    state,
    verb,
    target,
    mono,
    title,
    counts,
    onClick,
    expanded,
    chevron,
    note,
}) => {
    // MO1: "Running" becomes "Ran" with a short fade; the first words of a row do not fade
    const firstVerbRef = React.useRef(verb)
    const content = (
        <>
            <StepDot state={state} />
            <span
                key={verb}
                className={cn('shrink-0', firstVerbRef.current !== verb && 'animate-chat-row-in')}
            >
                {verb}
            </span>
            {target && (
                <span
                    className={cn(
                        'min-w-0 truncate text-[#D6D5D4]',
                        mono && 'font-mono text-[13px]'
                    )}
                >
                    {target}
                </span>
            )}
            {counts && (
                <span className="flex shrink-0 items-center gap-[6px] font-mono text-[13px] font-medium">
                    {counts.showAdded && <span className="text-[#4ADE80]">+{counts.added}</span>}
                    {counts.showRemoved && (
                        <span className="text-[#F87171]">-{counts.removed}</span>
                    )}
                </span>
            )}
            {note && <span className="shrink-0">{note}</span>}
            {chevron && <TrailingChevron open={Boolean(expanded)} />}
        </>
    )
    if (!onClick) {
        return (
            <div className={ROW} title={title}>
                {content}
            </div>
        )
    }
    return (
        <button
            type="button"
            onClick={onClick}
            title={title}
            aria-expanded={expanded}
            className={cn(ROW, 'cursor-pointer hover:text-[#C4C3C2]')}
        >
            {content}
        </button>
    )
}

/** the output of a command, opened by a click on its row, never by itself */
const OutputBox: React.FC<{ output: string }> = ({ output }) => (
    <pre className="my-1 ml-[13px] max-h-56 overflow-auto rounded-[8px] border border-[#242323] bg-[#101010] px-2.5 py-2 font-mono text-[12.5px] leading-[1.55] text-[#A1A09F] whitespace-pre-wrap break-words select-text">
        {output.trim()}
    </pre>
)

const verbs = (
    block: CommandBlock
): { live: string; done: string; target: string; mono: boolean } => {
    const input = parseToolInput(block.toolInput)
    switch (classifyTool(block.toolName)) {
        case 'command':
            return { live: 'Running', done: 'Ran', target: commandTextOf(input), mono: true }
        case 'web':
            return {
                live: 'Searching the web',
                done: 'Searched the web',
                target: webQuery(input),
                mono: false,
            }
        case 'fetch':
            return { live: 'Fetching', done: 'Fetched', target: webQuery(input), mono: false }
        case 'agent':
            return { live: 'Agent', done: 'Agent', target: agentRole(input), mono: false }
        default: {
            if (block.toolName === 'run_skill') {
                const target = String(input.skillName || '')
                return { live: 'Using skill', done: 'Used skill', target, mono: false }
            }
            const name = humanizeToolName(block.toolName || 'tool')
            return { live: name, done: name, target: '', mono: false }
        }
    }
}

/**
 * AR6-A: share_file as "Shared after-fix.png"; a click opens the file in the Artifacts tab.
 * A share that failed says why on click, like a failed command.
 */
const ShareStepRow: React.FC<{ block: CommandBlock }> = ({ block }) => {
    const [open, setOpen] = React.useState(false)
    const state = stateOf(block)
    const name = sharedFileNameOf(block)
    const path = String(parseToolInput(block.toolInput).path || '') || name
    if (state === 'live') {
        return <StepRow state="live" verb="Sharing" target={name} title={path} />
    }
    if (state === 'failed') {
        const output = block.output?.trim() ? block.output : ''
        return (
            <div className="min-w-0">
                <StepRow
                    state="failed"
                    verb="Share"
                    target={name}
                    title={path}
                    onClick={output ? () => setOpen((value) => !value) : undefined}
                    expanded={output ? open : undefined}
                />
                {output && (
                    <Collapse open={open}>
                        <OutputBox output={output} />
                    </Collapse>
                )}
            </div>
        )
    }
    return (
        <StepRow
            state="done"
            verb="Shared"
            target={name}
            title={path}
            onClick={() => requestWorkspaceArtifact(name ? { name } : undefined)}
        />
    )
}

/** a command, a web search, an agent or any other tool: output on click */
const OtherToolStepRow: React.FC<{ block: CommandBlock }> = ({ block }) => {
    const [open, setOpen] = React.useState(false)
    const state = stateOf(block)
    const { live, done, target, mono } = verbs(block)
    const output = block.output?.trim() ? block.output : ''
    return (
        <div className="min-w-0">
            <StepRow
                state={state}
                verb={state === 'live' ? live : done}
                target={target}
                mono={mono}
                title={target || undefined}
                onClick={output ? () => setOpen((value) => !value) : undefined}
                expanded={output ? open : undefined}
            />
            {output && (
                <Collapse open={open}>
                    <OutputBox output={output} />
                </Collapse>
            )}
        </div>
    )
}

/** one tool call's row: a share_file call has its own */
export const ToolStepRow: React.FC<{ block: CommandBlock }> = React.memo(({ block }) =>
    classifyTool(block.toolName) === 'share' ? (
        <ShareStepRow block={block} />
    ) : (
        <OtherToolStepRow block={block} />
    )
)
ToolStepRow.displayName = 'ToolStepRow'

/** "3 times", and ", 2 failed" when some runs failed */
export const repeatNote = (states: StepState[]): string => {
    const failed = states.filter((state) => state === 'failed').length
    return `${states.length} times${failed > 0 ? `, ${failed} failed` : ''}`
}

/**
 * CP2-B: runs of the same command, one after the other, as one row: "Ran bun test 3 times,
 * 2 failed". The dot is the state of the last run. A click opens the runs, each with its
 * own dot and output.
 */
export const RepeatStepRow: React.FC<{ blocks: CommandBlock[] }> = React.memo(({ blocks }) => {
    const railClass = useRailClass()
    const [open, setOpen] = React.useState(false)
    const states = blocks.map(stateOf)
    const state = states[states.length - 1] ?? 'done'
    const { live, done, target } = verbs(blocks[0]!)
    return (
        <div className="min-w-0" data-testid="repeat-step-row">
            <StepRow
                state={state}
                verb={state === 'live' ? live : done}
                target={target}
                mono
                title={target || undefined}
                note={repeatNote(states)}
                onClick={() => setOpen((value) => !value)}
                expanded={open}
                chevron
            />
            <Collapse open={open}>
                <div className={cn('my-[2px] flex flex-col gap-[1px]', railClass)}>
                    {blocks.map((block) => (
                        <OtherToolStepRow key={block.toolCallId} block={block} />
                    ))}
                </div>
            </Collapse>
        </div>
    )
})
RepeatStepRow.displayName = 'RepeatStepRow'

/** "Edited auth.routes.ts +12 -3": opens the file's diff in Changes */
export const FileStepRow: React.FC<{
    block: CommandBlock | Extract<MessageBlock, { type: 'file_change' }>
    change: FileChange
}> = React.memo(({ block, change }) => {
    const [open, setOpen] = React.useState(false)
    const state: StepState = block.type === 'command' ? stateOf(block) : 'done'
    const name = fileNameOf(change.path)
    if (state === 'live') {
        return (
            <StepRow
                state="live"
                verb={change.verb === 'Created' ? 'Creating' : 'Editing'}
                target={name}
                title={change.path}
            />
        )
    }
    if (state === 'failed') {
        const output = block.type === 'command' ? block.output || '' : ''
        return (
            <div className="min-w-0">
                <StepRow
                    state="failed"
                    verb={change.verb === 'Created' ? 'Create' : 'Edit'}
                    target={name}
                    title={change.path}
                    onClick={output.trim() ? () => setOpen((value) => !value) : undefined}
                    expanded={output.trim() ? open : undefined}
                />
                {output.trim() && (
                    <Collapse open={open}>
                        <OutputBox output={output} />
                    </Collapse>
                )}
            </div>
        )
    }
    return (
        <StepRow
            state="done"
            verb={change.verb}
            target={name}
            title={change.path}
            counts={{
                added: change.added,
                removed: change.removed,
                showAdded: change.verb !== 'Deleted',
                showRemoved: change.verb !== 'Created',
            }}
            onClick={() => requestWorkspaceChanges(change.path)}
        />
    )
})
FileStepRow.displayName = 'FileStepRow'

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

const exploreRowOf = (block: CommandBlock) => {
    const input = parseToolInput(block.toolInput)
    const kind = exploreKind(block.toolName)
    const target = exploreTarget(block.toolName, input)
    if (kind === 'read') {
        return { kind, verb: 'Read', target: fileNameOf(target), title: target, mono: false }
    }
    if (kind === 'list') {
        return { kind, verb: 'Listed', target, title: target, mono: false }
    }
    return { kind, verb: 'Searched', target, title: target, mono: true }
}

const ExploreChild: React.FC<{ block: CommandBlock }> = ({ block }) => {
    const row = exploreRowOf(block)
    return (
        <StepRow
            state={stateOf(block)}
            verb={row.verb}
            target={row.target}
            mono={row.mono}
            title={row.title}
        />
    )
}

/**
 * Back-to-back reads, searches and lists as one row: "Explored 3 files, 1 search". Open
 * while it is the newest step of a live turn, closed after; a click toggles it.
 */
export const ExploreStepRow: React.FC<{ blocks: CommandBlock[]; active: boolean }> = React.memo(
    ({ blocks, active }) => {
        const railClass = useRailClass()
        const [toggled, setToggled] = React.useState<boolean | null>(null)
        // a row that opened in the live turn stays open until the turn ends: closing it when
        // the next step came pulled the whole chat down by its lines while it streamed
        const [wasActive, setWasActive] = React.useState(active)
        if (active && !wasActive) setWasActive(true)
        // the user's click wins; until then the row follows the turn
        const open = toggled ?? (active || wasActive)

        if (blocks.length === 1) return <ExploreChild block={blocks[0]!} />

        const files = new Set<string>()
        let searches = 0
        let lists = 0
        for (const block of blocks) {
            const row = exploreRowOf(block)
            if (row.kind === 'read') files.add(row.title)
            else if (row.kind === 'list') lists++
            else searches++
        }
        const parts: string[] = []
        if (files.size > 0) parts.push(plural(files.size, 'file', 'files'))
        if (searches > 0) parts.push(plural(searches, 'search', 'searches'))
        if (lists > 0) parts.push(plural(lists, 'directory', 'directories'))

        const states = blocks.map(stateOf)
        const state: StepState = states.includes('live')
            ? 'live'
            : states.every((s) => s === 'failed')
              ? 'failed'
              : 'done'

        return (
            <div className="min-w-0">
                <StepRow
                    state={state}
                    verb={state === 'live' ? 'Exploring' : 'Explored'}
                    target={parts.join(', ')}
                    onClick={() => setToggled(!open)}
                    expanded={open}
                    chevron
                />
                <Collapse open={open}>
                    <div className={cn('my-[2px] flex flex-col gap-[1px]', railClass)}>
                        {blocks.map((block) => (
                            <ExploreChild key={block.toolCallId} block={block} />
                        ))}
                    </div>
                </Collapse>
            </div>
        )
    }
)
ExploreStepRow.displayName = 'ExploreStepRow'

/**
 * update_plan: "Planned · 3 steps", later "Updated plan · 2 of 3 · <the step it moved to>"
 * (PU5-B, review CaB4w3o48ULcjs1vjC6vMb); a click opens its steps
 */
export const PlanStepRow: React.FC<{
    block: CommandBlock
    items: PlanItem[]
    first: boolean
    /** P1-C: the turn ended with this plan; its open steps were left */
    ended?: boolean
}> = React.memo(({ block, items, first, ended = false }) => {
    const railClass = useRailClass()
    const [open, setOpen] = React.useState(false)
    const progress = planProgress(items)
    const total = progress?.total ?? items.length
    return (
        <div className="min-w-0">
            <StepRow
                state={stateOf(block)}
                verb={first ? 'Planned' : 'Updated plan'}
                target={
                    ended && progress && !progress.allDone
                        ? `· ${progress.done} of ${total} · ${total - progress.done} not done`
                        : first
                          ? `· ${plural(total, 'step', 'steps')}`
                          : `· ${progress?.done ?? 0} of ${total}${
                                progress?.current && !progress.allDone
                                    ? ` · ${progress.current.text}`
                                    : ''
                            }`
                }
                onClick={progress ? () => setOpen((value) => !value) : undefined}
                expanded={open}
            />
            {progress && (
                <Collapse open={open}>
                    <PlanChecklist
                        progress={progress}
                        ended={ended}
                        className={cn('my-[2px]', railClass)}
                    />
                </Collapse>
            )}
        </div>
    )
})
PlanStepRow.displayName = 'PlanStepRow'

/** a closed thought: "Thought for 6s" when timed live here, else "Thought"; opens its text */
/**
 * The text of an open thought: at most 8 lines, the rest scrolls inside. A soft bottom edge
 * says there is more, until the end is in view.
 */
const ThoughtText: React.FC<{ text: string }> = ({ text }) => {
    const ref = React.useRef<HTMLDivElement | null>(null)
    const [more, setMore] = React.useState(false)
    const measure = React.useCallback(() => {
        const el = ref.current
        if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 2)
    }, [])
    React.useLayoutEffect(() => {
        measure()
        const el = ref.current
        if (!el || typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        return () => observer.disconnect()
    }, [measure, text])
    const fade = 'linear-gradient(#000 75%, transparent)'
    return (
        <div
            ref={ref}
            onScroll={measure}
            data-thought-text
            className="max-h-[173px] overflow-y-auto chat-scrollbar text-[13.5px] leading-[1.6] text-[#8E8D8C] whitespace-pre-wrap break-words select-text"
            style={more ? { maskImage: fade, WebkitMaskImage: fade } : undefined}
        >
            {text}
        </div>
    )
}

/** a grey fold row that opens a text of at most 8 lines: a thought, a context summary */
const FoldTextRow: React.FC<{ label: string; text: string }> = ({ label, text }) => {
    const railClass = useRailClass()
    const [open, setOpen] = React.useState(false)
    return (
        <div className="min-w-0">
            <button
                type="button"
                onClick={text ? () => setOpen((value) => !value) : undefined}
                aria-expanded={text ? open : undefined}
                className={cn(ROW, text && 'cursor-pointer hover:text-[#C4C3C2]')}
            >
                <span>{label}</span>
                {text && <TrailingChevron open={open} />}
            </button>
            {text && (
                <Collapse open={open}>
                    <div className={cn('my-1', railClass)}>
                        <ThoughtText text={text} />
                    </div>
                </Collapse>
            )}
        </div>
    )
}

export const ThoughtRow: React.FC<{ content: string; durationMs?: number }> = React.memo(
    ({ content, durationMs }) => {
        const seconds = durationMs !== undefined ? Math.max(1, Math.round(durationMs / 1000)) : null
        const label =
            seconds === null
                ? 'Thought'
                : seconds < 60
                  ? `Thought for ${seconds}s`
                  : `Thought for ${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
        return <FoldTextRow label={label} text={content.trim()} />
    }
)
ThoughtRow.displayName = 'ThoughtRow'

/**
 * An event that is not a step and not a reply, as a grey row in the look of the step rows
 * (LN1 to LN4: the chat has no rule across it). With `detail` the row folds open on that
 * text, as a thought does: "Compacted the context" (LN2-B). Without it the row is plain
 * words: "Stopped" (LN1-D), "Screen restarted" (LN4-B).
 */
export const NoticeRow: React.FC<{ label: string; detail?: string }> = React.memo(
    ({ label, detail }) => {
        const text = detail?.trim()
        if (text) return <FoldTextRow label={label} text={text} />
        return (
            <div className={ROW} data-notice-row>
                <span className="truncate">{label}</span>
            </div>
        )
    }
)
NoticeRow.displayName = 'NoticeRow'
