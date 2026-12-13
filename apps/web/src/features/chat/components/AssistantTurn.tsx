import React from 'react'

import { ComputerStepsRow } from './ComputerStepRows'
import { ErrorCard } from './ErrorCard'
import { InteractiveQuestionCard } from './InteractiveQuestionCard'
import { ReplyMarkdown } from './ReplyMarkdown'
import {
    Collapse,
    ExploreStepRow,
    FileStepRow,
    NoticeDivider,
    PlanStepRow,
    ROW,
    ThoughtRow,
    ToolStepRow,
    TrailingChevron,
} from './StepRows'

import type { Message } from '@/features/chat/types'

import { useAppStore } from '@/app/store'
import { formatElapsed } from '@/features/chat/lib/activity'
import { TEST_APP_PROMPT, requestPromptSend } from '@/features/chat/lib/promptRequest'
import { parseToolInput, summarizeFileChanges } from '@/features/chat/lib/toolSteps'
import {
    buildTurnItems,
    layoutFinishedTurn,
    turnDurationMs,
    type TurnItem,
} from '@/features/chat/lib/turnItems'
import { screenAPI } from '@/features/preview/api/screen'
import { useCreatePullRequest } from '@/features/preview/hooks/useCreatePullRequest'
import { useOfferedPushedBranch } from '@/features/preview/hooks/usePullRequestOffer'
import { useReviewDrafts } from '@/features/preview/lib/changesState'
import { openWhenScreenLive, showComputer } from '@/features/preview/lib/computerOpen'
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

/**
 * CU14-A + DV1-B: shows the Computer tab (which wakes or starts the computer), opens the
 * app's port on the desktop when one is known, and asks the agent to test the change there
 */
export const TestTheAppButton: React.FC<{ sessionId: string }> = ({ sessionId }) => {
    const [failed, setFailed] = React.useState(false)
    const appPort = useAppStore((state) =>
        state.previewPorts?.sessionId === sessionId
            ? (state.previewPorts.port ?? state.previewPorts.ports[0] ?? null)
            : null
    )
    const testTheApp = () => {
        showComputer(sessionId)
        // the screen may still be starting: the open waits for it, the prompt does not. when
        // it cannot open, the agent opens the app itself from the prompt
        if (appPort) {
            void openWhenScreenLive({
                sessionId,
                open: () => screenAPI.openPort(sessionId, appPort),
            })
        }
        setFailed(!requestPromptSend(sessionId, TEST_APP_PROMPT))
    }
    return (
        <button
            type="button"
            onClick={testTheApp}
            title={failed ? 'Could not send. Try again from the prompt box.' : undefined}
            className={cn(
                'shrink-0 rounded-[8px] border border-[#383736] px-2.5 py-1 text-[12px] font-medium text-[#D6D5D4] hover:bg-[#242323] cursor-pointer transition-colors',
                failed && 'border-[#F87171]'
            )}
        >
            Test the app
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
    // comments left in the Changes tab and not sent yet (RV4)
    const draftCount = useReviewDrafts(sessionId).length
    if (summary.files === 0 && !offer) return null
    return (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-[10px] border border-[#2A2928] px-2.5 py-[7px] text-[13.5px] text-[#D6D5D4] font-sans whitespace-nowrap">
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
                        {draftCount > 0 ? `Review · ${draftCount}` : 'Review'}
                    </button>
                </>
            )}
            {offer && sessionId && <TestTheAppButton sessionId={sessionId} />}
            {offer && sessionId && <CreatePullRequestButton sessionId={sessionId} />}
        </div>
    )
}

/** one item of a turn as its row; `newest` keeps a live Explored row open */
const itemRow = (
    item: TurnItem,
    newest: boolean,
    live: boolean,
    sessionId?: string | null,
    onRetry?: () => void
): React.ReactNode => {
    switch (item.kind) {
        case 'thought':
            // the live line names a thought while it is written
            if (item.streaming && live) return null
            return <ThoughtRow content={item.content} durationMs={item.durationMs} />
        case 'explore':
            return <ExploreStepRow blocks={item.blocks} active={newest} />
        case 'computer':
            return <ComputerStepsRow blocks={item.blocks} active={live} sessionId={sessionId} />
        case 'tool':
            return <ToolStepRow block={item.block} />
        case 'file':
            return <FileStepRow block={item.block} change={item.change} />
        case 'plan':
            return <PlanStepRow block={item.block} items={item.items} first={item.first} />
        case 'question': {
            const questions = parseToolInput(item.block.toolInput).questions
            if (!Array.isArray(questions) || questions.length === 0) {
                return <ToolStepRow block={item.block} />
            }
            const answered = item.block.status === 'success'
            return (
                <div className="my-1">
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
                <div className="my-1">
                    <ReplyMarkdown content={item.content} streaming={newest} />
                </div>
            )
        case 'compaction':
            return <NoticeDivider label="Context compacted" detail={item.summary} />
        case 'interrupt':
            return <NoticeDivider label="Stopped" />
        case 'error':
            return (
                <div className="my-1">
                    <ErrorCard error={item.error} facts={item.facts} onRetry={onRetry} />
                </div>
            )
        default:
            return null
    }
}

/**
 * The rows of a list of items. In a live turn each new row fades in (opacity only, so the
 * live line under them moves once) and the newest Explored row stays open.
 */
const ItemRows: React.FC<{
    items: TurnItem[]
    live: boolean
    sessionId?: string | null
    onRetry?: () => void
}> = ({ items, live, sessionId, onRetry }) => (
    <>
        {items.map((item, index) => {
            const node = itemRow(item, live && index === items.length - 1, live, sessionId, onRetry)
            if (node === null) return null
            if (!live) return <React.Fragment key={item.key}>{node}</React.Fragment>
            return (
                <div key={item.key} className="min-w-0 animate-chat-row-in">
                    {node}
                </div>
            )
        })}
    </>
)

/**
 * "Worked for 2m 14s · 9 steps": the closed steps of a finished turn; a click opens them.
 * `closing`: the turn just ended in this tab, so the row starts open and folds shut.
 */
const WorkedRow: React.FC<{
    durationMs: number | null
    stepCount: number
    closing: boolean
    children: React.ReactNode
}> = ({ durationMs, stepCount, closing, children }) => {
    const [open, setOpen] = React.useState(closing)
    React.useEffect(() => {
        if (!closing) return
        // two frames: the open rows paint once, then the fold moves
        let second = 0
        const first = requestAnimationFrame(() => {
            second = requestAnimationFrame(() => setOpen(false))
        })
        return () => {
            cancelAnimationFrame(first)
            cancelAnimationFrame(second)
        }
    }, [closing])
    return (
        <div className="min-w-0">
            <button
                type="button"
                onClick={() => setOpen((value) => !value)}
                aria-expanded={open}
                className={cn(ROW, 'cursor-pointer hover:text-[#C4C3C2]')}
            >
                <span className="truncate">
                    {durationMs !== null ? `Worked for ${formatElapsed(durationMs)}` : 'Worked'}
                    <span className="text-[#5E5D5C]"> · </span>
                    {stepCount} {stepCount === 1 ? 'step' : 'steps'}
                </span>
                <TrailingChevron open={open} />
            </button>
            <Collapse open={open}>
                <div className="mt-1 mb-1 ml-[2px] flex flex-col gap-1 pl-[13px]">{children}</div>
            </Collapse>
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
    // the turn ended while this tab watched it: its steps fold shut with motion, and the
    // reply (already on screen while it streamed) stays where it is
    const [wasLive, setWasLive] = React.useState(live)
    const [justEnded, setJustEnded] = React.useState(false)
    if (wasLive !== live) {
        setWasLive(live)
        if (wasLive && !live) setJustEnded(true)
    }

    if (live) {
        return (
            <div data-turn="live" className="flex w-full min-w-0 flex-col gap-1 pl-1 font-sans">
                <ItemRows items={items} live sessionId={sessionId} />
            </div>
        )
    }

    const layout = layoutFinishedTurn(items)
    return (
        <div data-turn="done" className="flex w-full min-w-0 flex-col gap-1 pl-1 font-sans">
            {layout.stepCount > 0 ? (
                <WorkedRow
                    durationMs={turnDurationMs(promptCreatedAt, messages)}
                    stepCount={layout.stepCount}
                    closing={justEnded}
                >
                    <ItemRows items={layout.steps} live={false} sessionId={sessionId} />
                </WorkedRow>
            ) : (
                <ItemRows items={layout.steps} live={false} sessionId={sessionId} />
            )}
            <ItemRows items={layout.questions} live={false} sessionId={sessionId} />
            {layout.reply.length > 0 && (
                <div className="flex min-w-0 flex-col">
                    <ItemRows items={layout.reply} live={false} sessionId={sessionId} />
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
