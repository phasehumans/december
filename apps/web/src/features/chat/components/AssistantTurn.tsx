import { CONTINUE_PROMPT } from '@december/shared/run-waiting'
import React from 'react'

import { actionsRowClass, clockTime, CopyButton, fullTime } from './ChatActions'
import { ComputerStepsRow } from './ComputerStepRows'
import { ErrorCard } from './ErrorCard'
import { formatQuestionAnswer, InteractiveQuestionCard } from './InteractiveQuestionCard'
import { ReplyMarkdown } from './ReplyMarkdown'
import { SetupStepRows } from './SetupStepRows'
import {
    Collapse,
    ExploreStepRow,
    FileStepRow,
    NoticeRow,
    PlanStepRow,
    RepeatStepRow,
    ROW,
    ThoughtRow,
    ToolStepRow,
    TrailingChevron,
} from './StepRows'

import type { Message } from '@/features/chat/types'

import { useAppStore } from '@/app/store'
import { formatElapsed } from '@/features/chat/lib/activity'
import { TEST_APP_PROMPT, requestPromptSend } from '@/features/chat/lib/promptRequest'
import { setupStepsFolded } from '@/features/chat/lib/setupSteps'
import { parseToolInput, summarizeFileChanges } from '@/features/chat/lib/toolSteps'
import {
    buildTurnItems,
    layoutFinishedTurn,
    turnDurationMs,
    workSummary,
    type TurnItem,
} from '@/features/chat/lib/turnItems'
import { screenAPI } from '@/features/preview/api/screen'
import { useCreatePullRequest } from '@/features/preview/hooks/useCreatePullRequest'
import { useOfferedPushedBranch } from '@/features/preview/hooks/usePullRequestOffer'
import { useReviewDrafts } from '@/features/preview/lib/changesState'
import { openWhenScreenLive, showComputer } from '@/features/preview/lib/computerOpen'
import { lastPlanFinisherId } from '@/features/preview/lib/pullRequestState'
import { requestWorkspaceChanges } from '@/features/preview/lib/workspaceTabRequest'
import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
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
    /** the last turn of the chat: its Copy row shows on a phone too (HV1-B) */
    last?: boolean
    /**
     * sends a message the way the prompt box does: Continue at the step limit (ST1-B) and the
     * answer of a parked question (ST6-B). Only the last turn has it, while no run works
     */
    onSend?: (prompt: string) => void
}

/** the small spinner of a button at work ("Creating…") */
const ButtonSpinner: React.FC = () => (
    <span
        aria-hidden="true"
        className="mr-1.5 inline-block h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent align-[-1px] motion-reduce:animate-none"
    />
)

const TEST_APP_FAILURE = 'Could not send. Try again from the prompt box.'

// the small secondary button of the chat cards (SECONDARY in ErrorCard)
const SECONDARY_BUTTON =
    'btn-press shrink-0 rounded-[8px] border border-[#333333] bg-[#1E1E1E] px-2.5 py-1 text-[12px] font-medium text-[#EDEDEF] hover:bg-[#252525] cursor-pointer'

/**
 * ST1-B: the run used all its steps before the task was done. Continue starts a new run of
 * the session with a short "Continue", as a message from the box does; the last turn only.
 * LN3-B: a card in the look of the error card, the other thing in the chat that needs a click
 */
const StepLimitCard: React.FC<{
    /** how many steps the run had, when the server said it */
    limit?: number
    onContinue?: () => void
}> = ({ limit, onContinue }) => (
    <div
        data-testid="step-limit-row"
        className="my-1 flex flex-col gap-[3px] rounded-[10px] border border-[#2A2928] bg-[#181818] px-3 py-2.5 font-sans"
    >
        <div className="text-[13.5px] font-medium leading-[1.5] text-[#EDEDED]">
            Step limit reached
        </div>
        <div className="text-[13px] leading-[1.55] text-[#8E8D8C]">
            December used all {limit ? `${limit} steps` : 'the steps'} of this run. The work so far
            is kept.
        </div>
        {onContinue && (
            <div className="mt-[7px] flex">
                <button
                    type="button"
                    onClick={onContinue}
                    className={cn(primaryButtonClass, 'btn-press shrink-0')}
                >
                    Continue
                </button>
            </div>
        )}
    </div>
)

/**
 * the grey line under the overview row when "Create pull request" fails (PR1-B): "Could not
 * open the pull request: the branch has no commits yet."
 */
export const pullRequestFailureLine = (error: string): string => {
    const reason = error.trim().replace(/[.\s]+$/, '')
    if (!reason || /^could not (create|open) the pull request/i.test(reason)) {
        return 'Could not open the pull request.'
    }
    // "Branch has no commits" reads on after the colon; "GitHub refused" keeps its capital
    const lowered = /^[A-Z][a-z]*(\s|$)/.test(reason)
        ? reason[0]!.toLowerCase() + reason.slice(1)
        : reason
    return `Could not open the pull request: ${lowered}.`
}

/**
 * CU14-A + DV1-B: shows the Computer tab (which wakes or starts the computer), opens the
 * app's port on the desktop when one is known, and asks the agent to test the change there.
 * When the prompt could not be sent the button reads Try again and `onFailedChange` tells the
 * overview row, which shows the grey line (PR1-B)
 */
export const TestTheAppButton: React.FC<{
    sessionId: string
    onFailedChange?: (failed: boolean) => void
}> = ({ sessionId, onFailedChange }) => {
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
        const next = !requestPromptSend(sessionId, TEST_APP_PROMPT)
        setFailed(next)
        onFailedChange?.(next)
    }
    return (
        <button
            type="button"
            onClick={testTheApp}
            className="btn-press shrink-0 rounded-[8px] border border-[#383736] px-2.5 py-1 text-[12px] font-medium text-[#D6D5D4] hover:bg-[#242323] cursor-pointer"
        >
            {failed ? 'Try again' : 'Test the app'}
        </button>
    )
}

/**
 * Test the app and Create pull request on the turn that finished the plan, while the branch
 * has no pull request. A failure is one grey line under the row, and its button reads Try again
 * (PR1-B)
 */
const PullRequestOffer: React.FC<{ sessionId: string }> = ({ sessionId }) => {
    const { create, isPending, error } = useCreatePullRequest(sessionId)
    const [testFailed, setTestFailed] = React.useState(false)
    return (
        <>
            <TestTheAppButton sessionId={sessionId} onFailedChange={setTestFailed} />
            <button
                type="button"
                onClick={() => void create()}
                disabled={isPending}
                aria-busy={isPending}
                className={cn(primaryButtonClass, 'btn-press shrink-0 border border-[#EDEDED]')}
            >
                {isPending ? (
                    <>
                        <ButtonSpinner />
                        Creating…
                    </>
                ) : error ? (
                    'Try again'
                ) : (
                    'Create pull request'
                )}
            </button>
            {testFailed && (
                <div
                    data-testid="overview-failure"
                    className="basis-full whitespace-normal text-[12.5px] text-[#8E8D8C]"
                >
                    {TEST_APP_FAILURE}
                </div>
            )}
            {error && !isPending && (
                <div
                    data-testid="overview-failure"
                    className="basis-full whitespace-normal text-[12.5px] text-[#8E8D8C]"
                >
                    {pullRequestFailureLine(error)}
                </div>
            )}
        </>
    )
}

/** how long the numbers of a turn that just ended take to count up (MO2) */
const COUNT_UP_MS = 400

/** `target`, or while `active` a number that counts from 0 to it over 400 ms */
const useCountUp = (target: number, active: boolean): number => {
    const [value, setValue] = React.useState(active ? 0 : target)
    React.useEffect(() => {
        if (!active || target === 0) {
            setValue(target)
            return undefined
        }
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
            setValue(target)
            return undefined
        }
        const startedAt = performance.now()
        let frame = 0
        const tick = (now: number) => {
            const progress = Math.min(1, (now - startedAt) / COUNT_UP_MS)
            // ease-out: quick at first, slow into the last number
            setValue(Math.round(target * (1 - (1 - progress) ** 2)))
            if (progress < 1) frame = requestAnimationFrame(tick)
        }
        frame = requestAnimationFrame(tick)
        return () => cancelAnimationFrame(frame)
    }, [target, active])
    return value
}

/** "2 files changed +38 -3 · Review", and the pull request offer on the plan's last turn */
const TurnOverview: React.FC<{
    messages: Message[]
    finishesPlan: boolean
    sessionId?: string | null
    /** MO2: the turn just ended in this tab: the card rises and its numbers count up */
    fresh: boolean
}> = ({ messages, finishesPlan, sessionId, fresh }) => {
    const summary = React.useMemo(
        () => summarizeFileChanges(messages.flatMap((message) => message.blocks ?? [])),
        [messages]
    )
    // the same rule as the header and the phone sheet, and only on the last turn that
    // finished the plan. once the session has a pull request the chat shows its card instead
    const pushedBranch = useOfferedPushedBranch(sessionId)
    const lastFinisherId = useAppStore((state) => lastPlanFinisherId(state.messages))
    const isLastFinisher = finishesPlan && messages.some((message) => message.id === lastFinisherId)
    const offer = Boolean(isLastFinisher && sessionId && pushedBranch)
    // comments left in the Changes tab and not sent yet (RV4)
    const draftCount = useReviewDrafts(sessionId).length
    const added = useCountUp(summary.added, fresh)
    const removed = useCountUp(summary.removed, fresh)
    if (summary.files === 0 && !offer) return null
    return (
        <div
            data-testid="turn-overview"
            className={cn(
                'flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-[10px] border border-[#2A2928] px-2.5 py-[7px] text-[13.5px] text-[#D6D5D4] font-sans whitespace-nowrap',
                fresh && 'animate-card-rise'
            )}
        >
            {summary.files > 0 && (
                <>
                    <span>
                        {summary.files} {summary.files === 1 ? 'file' : 'files'} changed
                    </span>
                    <span className="font-mono text-[12px] font-medium text-[#4ADE80]">
                        +{added}
                    </span>
                    <span className="font-mono text-[12px] font-medium text-[#F87171]">
                        -{removed}
                    </span>
                    <span className="flex-1" />
                    <button
                        type="button"
                        onClick={() => requestWorkspaceChanges()}
                        className="btn-press font-medium text-[#EDEDEF] hover:text-white cursor-pointer"
                    >
                        {draftCount > 0 ? `Review · ${draftCount}` : 'Review'}
                    </button>
                </>
            )}
            {offer && sessionId && <PullRequestOffer sessionId={sessionId} />}
        </div>
    )
}

/** one item of a turn as its row; `newest` keeps a live Explored row open */
const itemRow = (
    item: TurnItem,
    newest: boolean,
    live: boolean,
    sessionId?: string | null,
    onRetry?: () => void,
    onSend?: (prompt: string) => void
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
        case 'repeat':
            return <RepeatStepRow blocks={item.blocks} />
        case 'file':
            return <FileStepRow block={item.block} change={item.change} />
        case 'plan':
            return <PlanStepRow block={item.block} items={item.items} first={item.first} />
        case 'question': {
            const questions = parseToolInput(item.block.toolInput).questions
            if (!Array.isArray(questions) || questions.length === 0) {
                return <ToolStepRow block={item.block} />
            }
            // ST6-B: a parked question waits for its answer after its run ended. The answer
            // goes out as a message, which starts the next run; once a later message exists
            // (the last turn is another one) the card stays closed
            const parked = item.block.parked === true
            const answered = item.block.status === 'success' && !parked
            return (
                <div className="my-1">
                    <InteractiveQuestionCard
                        // the card of a question that parks while open starts again
                        key={parked ? 'parked' : 'asked'}
                        sessionId={sessionId || ''}
                        questionId={item.block.toolCallId}
                        questions={questions}
                        initialAnswer={answered ? item.block.output : undefined}
                        disabled={answered || (parked && !onSend)}
                        onSubmitAnswer={
                            parked && onSend
                                ? (answer) => onSend(formatQuestionAnswer(answer))
                                : undefined
                        }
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
            // LN2-B: a fold row, like a thought; a click opens the summary
            return <NoticeRow label="Compacted the context" detail={item.summary} />
        case 'interrupt':
            // LN1-D: only a stop with no steps has this row; else the Worked row says it
            return <NoticeRow label="Stopped" />
        case 'step_limit':
            return (
                <StepLimitCard
                    limit={item.limit}
                    onContinue={onSend ? () => onSend(CONTINUE_PROMPT) : undefined}
                />
            )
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
    onSend?: (prompt: string) => void
}> = ({ items, live, sessionId, onRetry, onSend }) => (
    <>
        {items.map((item, index) => {
            const node = itemRow(
                item,
                live && index === items.length - 1,
                live,
                sessionId,
                onRetry,
                onSend
            )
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

/** "Worked for 2m 14s", or "Stopped after 1m 12s" when the user stopped the turn (LN1-D) */
export const workedLabel = (durationMs: number | null, stopped: boolean): string => {
    if (durationMs === null) return stopped ? 'Stopped' : 'Worked'
    return `${stopped ? 'Stopped after' : 'Worked for'} ${formatElapsed(durationMs)}`
}

/**
 * "Worked for 2m 14s · edited 2 files, ran 3 commands": the closed steps of a finished turn;
 * a click opens them. CP1-B: the row says what kind of work it was, or counts the steps when
 * they are of no named kind. `closing`: the turn just ended in this tab, so the row starts
 * open and folds shut.
 */
const WorkedRow: React.FC<{
    durationMs: number | null
    stepCount: number
    /** "edited 2 files, ran 3 commands", or null */
    summary: string | null
    stopped: boolean
    closing: boolean
    children: React.ReactNode
}> = ({ durationMs, stepCount, summary, stopped, closing, children }) => {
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
                data-testid="worked-row"
                // MO3: after a stop the row fades in where the live line was
                className={cn(
                    ROW,
                    'cursor-pointer hover:text-[#C4C3C2]',
                    closing && stopped && 'animate-chat-row-in'
                )}
            >
                <span className="truncate">
                    {workedLabel(durationMs, stopped)}
                    <span className="text-[#5E5D5C]"> · </span>
                    {summary ?? `${stepCount} ${stepCount === 1 ? 'step' : 'steps'}`}
                </span>
                <TrailingChevron open={open} />
            </button>
            <Collapse open={open}>
                <div className="mt-1 mb-1 ml-[2px] flex flex-col gap-1 pl-[13px]">{children}</div>
            </Collapse>
        </div>
    )
}

/**
 * HV1-B: Copy and the time under a reply, shown while the mouse is on the turn. The last
 * turn keeps its row in the flow (and shows it on a phone); the turns before it hang the
 * row in the gap under them, so the chat does not grow.
 */
const ReplyActions: React.FC<{ text: string; at?: string; last: boolean }> = ({
    text,
    at,
    last,
}) => {
    const time = clockTime(at)
    return (
        <div
            data-testid="reply-actions"
            className={cn(
                actionsRowClass(last, !last),
                '-ml-1',
                !last && 'absolute left-0 top-full z-[1]'
            )}
        >
            <CopyButton getText={() => text} label="Copy reply" />
            {time && (
                <span className="ml-1" title={fullTime(at)}>
                    {time}
                </span>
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
    onSend,
    last = false,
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

    // S3: the computer, clone and branch steps this tab saw; they fold once December writes
    const setupSteps = React.useMemo(
        () => messages.flatMap((message) => message.setupSteps ?? []),
        [messages]
    )
    const setupRows =
        setupSteps.length > 0 ? (
            <SetupStepRows
                steps={setupSteps}
                folded={messages.some((message) => setupStepsFolded(message.blocks))}
            />
        ) : null

    if (live) {
        return (
            <div data-turn="live" className="flex w-full min-w-0 flex-col gap-1 pl-1 font-sans">
                {setupRows}
                <ItemRows items={items} live sessionId={sessionId} />
            </div>
        )
    }

    const layout = layoutFinishedTurn(items)
    const replyText = layout.reply
        .map((item) => (item.kind === 'text' ? item.content.trim() : ''))
        .filter(Boolean)
        .join('\n\n')
    const lastMessage = messages[messages.length - 1]
    return (
        <div
            data-turn="done"
            className="group/msg relative flex w-full min-w-0 flex-col gap-1 pl-1 font-sans"
        >
            {setupRows}
            {layout.stepCount > 0 ? (
                <WorkedRow
                    durationMs={turnDurationMs(promptCreatedAt, messages)}
                    stepCount={layout.stepCount}
                    summary={workSummary(layout.steps)}
                    stopped={layout.stopped}
                    closing={justEnded}
                >
                    <ItemRows items={layout.steps} live={false} sessionId={sessionId} />
                </WorkedRow>
            ) : (
                <ItemRows items={layout.steps} live={false} sessionId={sessionId} />
            )}
            <ItemRows items={layout.questions} live={false} sessionId={sessionId} onSend={onSend} />
            {layout.reply.length > 0 && (
                <div className="flex min-w-0 flex-col">
                    <ItemRows items={layout.reply} live={false} sessionId={sessionId} />
                </div>
            )}
            <TurnOverview
                messages={messages}
                finishesPlan={finishesPlan}
                sessionId={sessionId}
                fresh={justEnded}
            />
            <ItemRows
                items={layout.tail}
                live={false}
                sessionId={sessionId}
                onRetry={onRetry}
                onSend={onSend}
            />
            {replyText && (
                <ReplyActions
                    text={replyText}
                    at={lastMessage?.updatedAt ?? lastMessage?.createdAt}
                    last={last}
                />
            )}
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
        prev.onRetry === next.onRetry &&
        prev.onSend === next.onSend &&
        prev.last === next.last
)
