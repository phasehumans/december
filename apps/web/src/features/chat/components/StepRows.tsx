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
    stepFailed,
    webQuery,
    type CommandBlock,
    type FileChange,
} from '@/features/chat/lib/toolSteps'
import { requestWorkspaceChanges } from '@/features/preview/lib/workspaceTabRequest'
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
        className={cn(
            'h-[6px] w-[6px] shrink-0 rounded-full',
            state === 'live' && 'bg-[#87B2F4]',
            state === 'failed' && 'bg-[#F87171]',
            state === 'done' && 'bg-[#5E5D5C]'
        )}
    />
)

const ROW =
    'flex w-full min-w-0 items-center gap-[7px] py-[1px] text-left text-[13.5px] leading-[1.6] text-[#8E8D8C] font-sans whitespace-nowrap'

export const Chevron: React.FC<{ open: boolean }> = ({ open }) => (
    <span
        aria-hidden="true"
        className={cn(
            'inline-block w-[6px] shrink-0 text-[12px] leading-none text-[#5E5D5C] transition-transform duration-150 motion-reduce:transition-none',
            open && 'rotate-90'
        )}
    >
        ›
    </span>
)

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
}) => {
    const content = (
        <>
            <StepDot state={state} />
            <span className="shrink-0">{verb}</span>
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
    <pre className="my-1 ml-[13px] max-h-56 overflow-auto rounded-[8px] border border-[#222225] bg-[#101010] px-2.5 py-2 font-mono text-[12.5px] leading-[1.55] text-[#A1A09F] whitespace-pre-wrap break-words select-text">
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
            const name = humanizeToolName(block.toolName || 'tool')
            return { live: name, done: name, target: '', mono: false }
        }
    }
}

/** a command, a web search, an agent or any other tool: output on click */
export const ToolStepRow: React.FC<{ block: CommandBlock }> = React.memo(({ block }) => {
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
            {open && output && <OutputBox output={output} />}
        </div>
    )
})
ToolStepRow.displayName = 'ToolStepRow'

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
                {open && output.trim() && <OutputBox output={output} />}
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
                />
                {open && (
                    <div className="my-[2px] ml-[2px] flex flex-col gap-[1px] border-l border-[#2A2A2D] pl-3">
                        {blocks.map((block) => (
                            <ExploreChild key={block.toolCallId} block={block} />
                        ))}
                    </div>
                )}
            </div>
        )
    }
)
ExploreStepRow.displayName = 'ExploreStepRow'

/** update_plan: "Planned · 3 steps", later "Updated plan · 2 of 3"; a click opens its steps */
export const PlanStepRow: React.FC<{ block: CommandBlock; items: PlanItem[]; first: boolean }> =
    React.memo(({ block, items, first }) => {
        const [open, setOpen] = React.useState(false)
        const progress = planProgress(items)
        const total = progress?.total ?? items.length
        return (
            <div className="min-w-0">
                <StepRow
                    state={stateOf(block)}
                    verb={first ? 'Planned' : 'Updated plan'}
                    target={
                        first
                            ? `· ${plural(total, 'step', 'steps')}`
                            : `· ${progress?.done ?? 0} of ${total}`
                    }
                    onClick={progress ? () => setOpen((value) => !value) : undefined}
                    expanded={open}
                />
                {open && progress && (
                    <PlanChecklist
                        progress={progress}
                        className="my-[2px] ml-[2px] border-l border-[#2A2A2D] pl-3"
                    />
                )}
            </div>
        )
    })
PlanStepRow.displayName = 'PlanStepRow'

/** a closed thought: "Thought for 6s" when timed live here, else "Thought"; opens its text */
export const ThoughtRow: React.FC<{ content: string; durationMs?: number }> = React.memo(
    ({ content, durationMs }) => {
        const [open, setOpen] = React.useState(false)
        const seconds = durationMs !== undefined ? Math.max(1, Math.round(durationMs / 1000)) : null
        const label =
            seconds === null
                ? 'Thought'
                : seconds < 60
                  ? `Thought for ${seconds}s`
                  : `Thought for ${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
        const text = content.trim()
        return (
            <div className="min-w-0">
                <button
                    type="button"
                    onClick={text ? () => setOpen((value) => !value) : undefined}
                    aria-expanded={text ? open : undefined}
                    className={cn(ROW, text && 'cursor-pointer hover:text-[#C4C3C2]')}
                >
                    <Chevron open={open} />
                    <span>{label}</span>
                </button>
                {open && text && (
                    <div className="my-1 ml-[2px] border-l border-[#2A2A2D] pl-3 text-[13.5px] leading-relaxed text-[#8E8D8C] whitespace-pre-wrap break-words select-text">
                        {text}
                    </div>
                )}
            </div>
        )
    }
)
ThoughtRow.displayName = 'ThoughtRow'

/** a thin centred line with grey words: "Context compacted" (opens the summary), "Stopped" */
export const NoticeDivider: React.FC<{ label: string; detail?: string }> = React.memo(
    ({ label, detail }) => {
        const [open, setOpen] = React.useState(false)
        const text = detail?.trim()
        const line = 'h-px flex-1 bg-[#2A2A2D]'
        return (
            <div className="my-1 min-w-0">
                <div className="flex items-center gap-2.5 text-[12.5px] text-[#8E8D8C]">
                    <span className={line} />
                    {text ? (
                        <button
                            type="button"
                            onClick={() => setOpen((value) => !value)}
                            aria-expanded={open}
                            className="cursor-pointer hover:text-[#C4C3C2]"
                        >
                            {label}
                        </button>
                    ) : (
                        <span>{label}</span>
                    )}
                    <span className={line} />
                </div>
                {open && text && (
                    <div className="mt-1.5 text-[13.5px] leading-relaxed text-[#8E8D8C] whitespace-pre-wrap break-words select-text">
                        {text}
                    </div>
                )}
            </div>
        )
    }
)
NoticeDivider.displayName = 'NoticeDivider'
