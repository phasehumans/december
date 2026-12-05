import React from 'react'

import { SwitchToCreditsButton } from './ChatMessage'
import { CopyButton } from './CopyButton'
import { InteractiveQuestionCard } from './InteractiveQuestionCard'
import { ReplyMarkdown } from './ReplyMarkdown'
import {
    Chevron,
    ExploreStepRow,
    FileStepRow,
    NoticeDivider,
    PlanStepRow,
    ThoughtRow,
    ToolStepRow,
} from './StepRows'

import type { Message } from '@/features/chat/types'

import { useAppStore } from '@/app/store'
import { formatElapsed } from '@/features/chat/lib/activity'
import { parseToolInput, summarizeFileChanges } from '@/features/chat/lib/toolSteps'
import {
    buildTurnItems,
    layoutFinishedTurn,
    replyText,
    turnDurationMs,
    type TurnItem,
} from '@/features/chat/lib/turnItems'
import { useCreatePullRequest } from '@/features/preview/hooks/useCreatePullRequest'
import { useOfferedPushedBranch } from '@/features/preview/hooks/usePullRequestOffer'
import { lastPlanFinisherId } from '@/features/preview/lib/pullRequestState'
import { requestWorkspaceChanges } from '@/features/preview/lib/workspaceTabRequest'
import { cn } from '@/shared/lib/utils'

interface AssistantTurnProps {
    /** the assistant messages between two messages of the user */
    messages: Message[]
    /** December works on this turn now: its steps stream open */
    live: boolean
    /** the session had a plan with open steps before this turn */
    planOpenBefore: boolean
    /** when the user sent the prompt of this turn */
    promptCreatedAt?: string
    /** this turn took the plan to done: its overview row offers the pull request once */
    finishesPlan: boolean
    sessionId?: string | null
    /** sends the last message of the user again; only the last turn has it */
    onRetry?: () => void
}

/** an error: a small red card, with Retry on the last turn */
const ErrorCard: React.FC<{
    error: string
    action?: 'switch_to_credits'
    onRetry?: () => void
}> = ({ error, action, onRetry }) => (
    <div className="rounded-[10px] border border-[#5B2A2A] bg-[#1C1414] px-3 py-[9px] text-[12.5px] leading-relaxed text-[#F1B4B4] font-sans">
        <div className="flex items-center gap-2.5">
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words select-text">
                {error}
            </span>
            {onRetry && (
                <button
                    type="button"
                    onClick={onRetry}
                    className="shrink-0 rounded-[8px] border border-[#333333] bg-[#1E1E1E] px-2.5 py-1 text-[12px] font-medium text-[#EDEDEF] hover:bg-[#252525] cursor-pointer transition-colors"
                >
                    Retry
                </button>
            )}
        </div>
        {action === 'switch_to_credits' && <SwitchToCreditsButton />}
    </div>
)

/** "Create pull request" on the turn that finished the plan, while the branch has none */
const CreatePullRequestButton: React.FC<{ sessionId: string }> = ({ sessionId }) => {
    const { create, isPending, error } = useCreatePullRequest(sessionId)
    return (
        <button
            type="button"
            onClick={() => void create()}
            disabled={isPending}
            title={error ?? undefined}
            className={cn(
                'shrink-0 rounded-[8px] border border-[#EDEDED] bg-[#EDEDED] px-2.5 py-1 text-[12px] font-medium text-[#141414] hover:bg-white cursor-pointer transition-colors disabled:opacity-60 disabled:cursor-default',
                error && 'border-[#F87171]'
            )}
        >
            {isPending ? 'Creating…' : 'Create pull request'}
        </button>
    )
}

/** "2 files changed +38 -3 · Review", and the pull request offer on the plan's last turn */
const TurnOverview: React.FC<{
    messages: Message[]
    finishesPlan: boolean
    sessionId?: string | null
}> = ({ messages, finishesPlan, sessionId }) => {
    const summary = React.useMemo(
        () => summarizeFileChanges(messages.flatMap((message) => message.blocks ?? [])),
        [messages]
    )
    // the same rule as the header and the phone sheet, and only on the last turn that
    // finished the plan
    const pushedBranch = useOfferedPushedBranch(sessionId)
    const lastFinisherId = useAppStore((state) => lastPlanFinisherId(state.messages))
    const isLastFinisher = finishesPlan && messages.some((message) => message.id === lastFinisherId)
    const offer = Boolean(isLastFinisher && sessionId && pushedBranch)
    if (summary.files === 0 && !offer) return null
    return (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-[10px] border border-[#2A2928] px-2.5 py-[7px] text-[12.5px] text-[#D6D5D4] font-sans whitespace-nowrap">
            {summary.files > 0 && (
                <>
                    <span>
                        {summary.files} {summary.files === 1 ? 'file' : 'files'} changed
                    </span>
                    <span className="font-mono text-[12px] font-medium text-[#4ADE80]">
                        +{summary.added}
                    </span>
                    <span className="font-mono text-[12px] font-medium text-[#F87171]">
                        -{summary.removed}
                    </span>
                    <span className="flex-1" />
                    <button
                        type="button"
                        onClick={() => requestWorkspaceChanges()}
                        className="font-medium text-[#EDEDEF] hover:text-white cursor-pointer"
                    >
                        Review
                    </button>
                </>
            )}
            {offer && sessionId && <CreatePullRequestButton sessionId={sessionId} />}
        </div>
    )
}

/** the rows of a list of items; `live` keeps the newest Explored row open */
const ItemRows: React.FC<{
    items: TurnItem[]
    live: boolean
    sessionId?: string | null
    onRetry?: () => void
}> = ({ items, live, sessionId, onRetry }) => (
    <>
        {items.map((item, index) => {
            const newest = live && index === items.length - 1
            switch (item.kind) {
                case 'thought':
                    // the live line names a thought while it is written
                    if (item.streaming && live) return null
                    return (
                        <ThoughtRow
                            key={item.key}
                            content={item.content}
                            durationMs={item.durationMs}
                        />
                    )
                case 'explore':
                    return <ExploreStepRow key={item.key} blocks={item.blocks} active={newest} />
                case 'tool':
                    return <ToolStepRow key={item.key} block={item.block} />
                case 'file':
                    return <FileStepRow key={item.key} block={item.block} change={item.change} />
                case 'plan':
                    return (
                        <PlanStepRow
                            key={item.key}
                            block={item.block}
                            items={item.items}
                            first={item.first}
                        />
                    )
                case 'question': {
                    const questions = parseToolInput(item.block.toolInput).questions
                    if (!Array.isArray(questions) || questions.length === 0) {
                        return <ToolStepRow key={item.key} block={item.block} />
                    }
                    const answered = item.block.status === 'success'
                    return (
                        <div key={item.key} className="my-1">
                            <InteractiveQuestionCard
                                sessionId={sessionId || ''}
                                questionId={item.block.toolCallId}
                                questions={questions}
                                initialAnswer={answered ? item.block.output : undefined}
                                disabled={answered}
                            />
                        </div>
                    )
                }
                case 'text':
                    return (
                        <div key={item.key} className="my-1">
                            <ReplyMarkdown content={item.content} />
                        </div>
                    )
                case 'compaction':
                    return (
                        <NoticeDivider
                            key={item.key}
                            label="Context compacted"
                            detail={item.summary}
                        />
                    )
                case 'interrupt':
                    return <NoticeDivider key={item.key} label="Stopped" />
                case 'error':
                    return (
                        <div key={item.key} className="my-1">
                            <ErrorCard error={item.error} action={item.action} onRetry={onRetry} />
                        </div>
                    )
                default:
                    return null
            }
        })}
    </>
)

/** "Worked for 2m 14s · 9 steps": the closed steps of a finished turn; a click opens them */
const WorkedRow: React.FC<{
    durationMs: number | null
    stepCount: number
    children: React.ReactNode
}> = ({ durationMs, stepCount, children }) => {
    const [open, setOpen] = React.useState(false)
    return (
        <div className="min-w-0">
            <button
                type="button"
                onClick={() => setOpen((value) => !value)}
                aria-expanded={open}
                className="flex w-full min-w-0 items-center gap-[7px] py-[1px] text-left text-[12.5px] leading-[1.6] text-[#8E8D8C] hover:text-[#C4C3C2] cursor-pointer whitespace-nowrap font-sans"
            >
                <Chevron open={open} />
                <span className="truncate">
                    {durationMs !== null ? `Worked for ${formatElapsed(durationMs)}` : 'Worked'}
                    <span className="text-[#5E5D5C]"> · </span>
                    {stepCount} {stepCount === 1 ? 'step' : 'steps'}
                </span>
            </button>
            {open && (
                <div className="mt-1 mb-1 ml-[2px] flex flex-col gap-1 border-l border-[#2A2A2D] pl-3">
                    {children}
                </div>
            )}
        </div>
    )
}

const AssistantTurnComponent: React.FC<AssistantTurnProps> = ({
    messages,
    live,
    planOpenBefore,
    promptCreatedAt,
    finishesPlan,
    sessionId,
    onRetry,
}) => {
    const items = React.useMemo(
        () => buildTurnItems(messages, planOpenBefore),
        [messages, planOpenBefore]
    )

    if (live) {
        return (
            <div data-turn="live" className="flex w-full min-w-0 flex-col gap-1 pl-1 font-sans">
                <ItemRows items={items} live sessionId={sessionId} />
            </div>
        )
    }

    const layout = layoutFinishedTurn(items)
    const reply = replyText(layout.reply)
    return (
        <div data-turn="done" className="flex w-full min-w-0 flex-col gap-1 pl-1 font-sans">
            {layout.stepCount > 0 ? (
                <WorkedRow
                    durationMs={turnDurationMs(promptCreatedAt, messages)}
                    stepCount={layout.stepCount}
                >
                    <ItemRows items={layout.steps} live={false} sessionId={sessionId} />
                </WorkedRow>
            ) : (
                <ItemRows items={layout.steps} live={false} sessionId={sessionId} />
            )}
            <ItemRows items={layout.questions} live={false} sessionId={sessionId} />
            {layout.reply.length > 0 && (
                <div className="group/copy flex min-w-0 flex-col">
                    <ItemRows items={layout.reply} live={false} sessionId={sessionId} />
                    {reply && <CopyButton text={reply} className="-ml-1.5 self-start" />}
                </div>
            )}
            <TurnOverview messages={messages} finishesPlan={finishesPlan} sessionId={sessionId} />
            <ItemRows items={layout.tail} live={false} sessionId={sessionId} onRetry={onRetry} />
        </div>
    )
}

const sameMessages = (a: Message[], b: Message[]) =>
    a.length === b.length && a.every((message, index) => message === b[index])

/** a turn re-renders only when its own messages or its place in the session change */
export const AssistantTurn = React.memo(
    AssistantTurnComponent,
    (prev, next) =>
        sameMessages(prev.messages, next.messages) &&
        prev.live === next.live &&
        prev.planOpenBefore === next.planOpenBefore &&
        prev.promptCreatedAt === next.promptCreatedAt &&
        prev.finishesPlan === next.finishesPlan &&
        prev.sessionId === next.sessionId &&
        prev.onRetry === next.onRetry
)
