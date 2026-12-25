import { useQuery } from '@tanstack/react-query'
import { ArrowDown } from 'lucide-react'
import React from 'react'

import { AppRunningRow } from './AppRunningRow'
import { AssistantTurn } from './AssistantTurn'
import { ChatMessage } from './ChatMessage'
import { ChatPromptInput } from './ChatPromptInput'
import { ChatScrollRuler, USER_MESSAGE_ATTR } from './ChatScrollRuler'
import { ComputerChatLine } from './ComputerChatLine'
import { LiveLine } from './LiveLine'
import { PlanStrip } from './PlanStrip'
import { NotPushedLine, PullRequestCard, useChatPullRequest } from './PullRequestCard'
import { QueuedMessages } from './QueuedMessages'
import { SpendLimitQuestionCard } from './SpendLimitQuestionCard'
import { NoticeRow } from './StepRows'

import type { ChatSidebarProps, Message, MessageBlock } from '@/features/chat/types'
import type { PromptInputSubmitOptions } from '@/features/home/types'

import { useAppStore } from '@/app/store'
import { useChatNotices } from '@/features/chat/hooks/useChatNotices'
import {
    finishesPlan,
    latestPlan,
    planInMessage,
    planProgress,
} from '@/features/chat/lib/agentPlan'
import { useChatDraft } from '@/features/chat/lib/chatDraft'
import { runningSetupLabel } from '@/features/chat/lib/setupSteps'
import { groupChatRows, pullRequestAnchorKey } from '@/features/chat/lib/turnItems'
import { generationAPI } from '@/features/generation/api/generation'
import { machineStatusOf } from '@/features/preview/lib/machineStatus'
import { lastPlanFinisherId } from '@/features/preview/lib/pullRequestState'
import { sessionAPI } from '@/features/sessions/api/session'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { cn } from '@/shared/lib/utils'

/** grey rows while the messages of a session load */
const ChatSkeleton: React.FC = () => (
    <div data-chat-skeleton className="flex flex-col gap-3 pt-1" aria-label="Loading the chat">
        <Skeleton className="ml-auto h-[34px] w-[62%] rounded-xl" />
        <Skeleton className="h-[10px] w-[78%] rounded-[5px]" />
        <Skeleton className="h-[10px] w-[54%] rounded-[5px]" />
    </div>
)

/** one empty list, so the live line does not see a new one on every render */
const EMPTY_BLOCKS: MessageBlock[] = []

const parseTime = (value?: string): number | null => {
    if (!value) return null
    const ms = Date.parse(value)
    return Number.isFinite(ms) ? ms : null
}

/** the first line of a message, for the ruler's hover label */
const firstLine = (content: string): string => {
    const line = (content || '').split('\n').find((part) => part.trim()) ?? ''
    const text = line.trim()
    if (!text) return 'Your message'
    return text.length > 80 ? `${text.slice(0, 80)}…` : text
}

/** a Stop with no end of the run after this long can be pressed again */
const STOP_RETRY_MS = 15_000

/** the prompt box with the shared draft (useChatDraft), unless the parent holds the text */
const DraftPromptInput: React.FC<React.ComponentProps<typeof ChatPromptInput>> = (props) => {
    const draft = useChatDraft((s) => s.draft)
    const setDraft = useChatDraft((s) => s.setDraft)
    const isControlled = props.value !== undefined
    return (
        <ChatPromptInput
            {...props}
            value={isControlled ? props.value : draft}
            onChange={isControlled ? props.onChange : setDraft}
        />
    )
}

export const ChatThread: React.FC<ChatSidebarProps> = ({
    notice,
    keepPlan = false,
    messages,
    onPromptSubmit,
    isGenerating,
    editPrompt,
    setEditPrompt,
    isApplyingEdit,
    isCollapsed,
    mode = 'sidebar',
    isAuthenticated,
    onOpenAuth,
    projectId,
    customWidth,
    isDragging,
    isPreviewCollapsed,
    header,
}) => {
    const scrollContainerRef = React.useRef<HTMLDivElement | null>(null)
    const contentRef = React.useRef<HTMLDivElement | null>(null)
    const [shouldAutoScroll, setShouldAutoScroll] = React.useState(true)
    const [hasNewActivity, setHasNewActivity] = React.useState(false)
    // more than a screen of chat below the view: the round button takes you back down
    const [farFromBottom, setFarFromBottom] = React.useState(false)
    // the ruler on the right edge shows (desktop, the chat scrolls): the native bar hides
    const [isRulerShown, setIsRulerShown] = React.useState(false)
    const prevMessagesLengthRef = React.useRef(messages.length)
    const [isMounted, setIsMounted] = React.useState(false)
    const isOpening = useAppStore((state) => state.isProjectOpening)
    const isGeneratingRef = React.useRef(isGenerating)
    isGeneratingRef.current = isGenerating

    // the session whose Stop was sent: the button waits until the run ends. A stop that
    // got no answer lets the button work again after a while
    const [stoppingId, setStoppingId] = React.useState<string | null>(null)
    const isStopping = Boolean(projectId) && stoppingId === projectId && isGenerating
    React.useEffect(() => {
        if (!stoppingId) return
        const timer = setTimeout(() => setStoppingId(null), STOP_RETRY_MS)
        return () => clearTimeout(timer)
    }, [stoppingId])
    React.useEffect(() => {
        if (!isGenerating) setStoppingId(null)
    }, [isGenerating])
    const handleStop = React.useMemo(
        () =>
            projectId
                ? () => {
                      setStoppingId(projectId)
                      generationAPI.stopSessionStream(projectId)
                  }
                : undefined,
        [projectId]
    )

    React.useEffect(() => {
        const timer = setTimeout(() => {
            setIsMounted(true)
        }, 50)
        return () => clearTimeout(timer)
    }, [])

    React.useEffect(() => {
        if (messages.length > prevMessagesLengthRef.current) {
            setShouldAutoScroll(true)
            setHasNewActivity(false)
        }
        prevMessagesLengthRef.current = messages.length
    }, [messages.length])

    const handleScroll = () => {
        const container = scrollContainerRef.current
        if (!container) return

        const threshold = 150
        const below = container.scrollHeight - container.scrollTop - container.clientHeight
        const isAtBottom = Math.abs(below) <= threshold

        setShouldAutoScroll(isAtBottom)
        setFarFromBottom(below > container.clientHeight)
        if (isAtBottom) setHasNewActivity(false)
    }

    React.useEffect(() => {
        const container = scrollContainerRef.current
        const content = contentRef.current
        if (!container || !content) return

        // the observer also calls once when it starts: only growth is new content
        let lastHeight = content.getBoundingClientRect().height

        const onContentResize = () => {
            const height = content.getBoundingClientRect().height
            const grew = height > lastHeight + 0.5
            lastHeight = height
            if (!shouldAutoScroll) {
                // the user reads back while December works: a dot on the button says
                // something new came
                if (grew && isGeneratingRef.current) setHasNewActivity(true)
                setFarFromBottom(
                    container.scrollHeight - container.scrollTop - container.clientHeight >
                        container.clientHeight
                )
                return
            }
            // the observer runs after layout and before paint: scrolling here keeps the new
            // line and the scroll in one frame. With a scroll on the next frame, the live line
            // at the end dropped out of view for one frame on every chunk.
            container.scrollTop = container.scrollHeight
        }

        const observer = new ResizeObserver(onContentResize)
        observer.observe(content)
        return () => observer.disconnect()
    }, [shouldAutoScroll])

    const jumpToLatest = () => {
        const container = scrollContainerRef.current
        if (container) container.scrollTop = container.scrollHeight
        setShouldAutoScroll(true)
        setHasNewActivity(false)
        setFarFromBottom(false)
    }

    const handleSubmit = (
        options?: PromptInputSubmitOptions,
        text = editPrompt ?? useChatDraft.getState().draft
    ) => {
        const nextPrompt = text.trim()

        if (!nextPrompt) {
            return
        }

        onPromptSubmit(nextPrompt, options)
        ;(setEditPrompt ?? useChatDraft.getState().setDraft)('')
    }

    // Retry on an error sends the last message of the user again, the way the box sends one
    const messagesRef = React.useRef(messages)
    messagesRef.current = messages
    const onPromptSubmitRef = React.useRef(onPromptSubmit)
    onPromptSubmitRef.current = onPromptSubmit
    const handleRetry = React.useCallback(() => {
        const list = messagesRef.current
        for (let i = list.length - 1; i >= 0; i--) {
            const message = list[i]!
            if (message.role === 'user' && message.content.trim()) {
                onPromptSubmitRef.current(message.content.trim())
                return
            }
        }
    }, [])

    // Continue at the step limit and the answer of a parked question go out like a message
    // from the box (ST1-B, ST6-B)
    const handleSend = React.useCallback((text: string) => {
        onPromptSubmitRef.current(text)
    }, [])

    const rows = React.useMemo(() => groupChatRows(messages), [messages])
    // notice rows ("You restarted Chrome") as they happen
    useChatNotices(projectId)

    // the turn December works on now: the last one, when the run streams in this tab or the
    // turn comes after the last message of the user
    let lastTurnIndex = -1
    for (let i = rows.length - 1; i >= 0; i--) {
        if (rows[i]!.type === 'turn') {
            lastTurnIndex = i
            break
        }
    }
    const lastTurn = lastTurnIndex >= 0 ? rows[lastTurnIndex] : undefined
    const lastTurnMessage =
        lastTurn?.type === 'turn' ? lastTurn.messages[lastTurn.messages.length - 1] : undefined
    const liveTurnIndex =
        isGenerating &&
        lastTurn &&
        // a notice row after the turn does not end it
        (rows.slice(lastTurnIndex + 1).every((row) => row.type === 'notice') ||
            Boolean(lastTurnMessage?.local))
            ? lastTurnIndex
            : -1

    // per turn: the prompt it answers, whether a plan was open before it, and whether it
    // took the plan to done
    const turnFacts = React.useMemo(() => {
        const facts = new Map<
            string,
            { promptCreatedAt?: string; planOpenBefore: boolean; finishesPlan: boolean }
        >()
        let planOpen = false
        let prompt: Message | undefined
        for (const row of rows) {
            if (row.type === 'user') {
                prompt = row.message
                continue
            }
            if (row.type === 'notice') continue
            const finishes = row.messages.some((_, offset) =>
                finishesPlan(messages, row.startIndex + offset)
            )
            facts.set(row.key, {
                promptCreatedAt: prompt?.createdAt,
                planOpenBefore: planOpen,
                finishesPlan: finishes,
            })
            for (const message of row.messages) {
                const plan = planInMessage(message)
                if (plan) planOpen = !planProgress(plan)?.allDone
            }
        }
        return facts
    }, [rows, messages])

    // the live line counts from the send of this tab, or from the prompt the run answers
    const runStartRef = React.useRef<number>(Date.now())
    const wasGeneratingRef = React.useRef(isGenerating)
    if (isGenerating && !wasGeneratingRef.current) runStartRef.current = Date.now()
    wasGeneratingRef.current = isGenerating

    const liveMessage = liveTurnIndex >= 0 ? lastTurnMessage : undefined
    const streamsHere = Boolean(liveMessage?.local)
    let lastPromptAt: number | null = null
    for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]!.role === 'user') {
            lastPromptAt = parseTime(messages[i]!.createdAt)
            break
        }
    }
    const turnStartedAt =
        (streamsHere ? parseTime(liveMessage?.createdAt) : lastPromptAt) ??
        lastPromptAt ??
        runStartRef.current

    // what the computer does before the agent starts: its step, or a paused one that wakes.
    // the workspace reads the session (useSessionMachine); the chat only looks at it here
    const { data: isComputerStarting = false } = useQuery({
        queryKey: ['session', projectId],
        queryFn: () => (projectId ? sessionAPI.getSession(projectId) : null),
        enabled: false,
        select: (session) => machineStatusOf(session) === 'starting',
    })
    const startStep =
        runningSetupLabel(liveMessage?.setupSteps) ??
        (isComputerStarting ? 'Starting computer' : undefined)

    // PR2-C: the session's pull request as a card after the turn it opened in; while that
    // turn still runs, or when no turn fits, at the end of the chat
    const chatPullRequest = useChatPullRequest(projectId)
    const pullRequestAnchor = React.useMemo(
        () =>
            chatPullRequest
                ? pullRequestAnchorKey(rows, chatPullRequest.openedAt, lastPlanFinisherId(messages))
                : null,
        [chatPullRequest, rows, messages]
    )
    const pullRequestAfterRow =
        pullRequestAnchor !== null &&
        !(liveTurnIndex >= 0 && rows[liveTurnIndex]?.key === pullRequestAnchor)
    const pullRequestCard = chatPullRequest ? (
        <PullRequestCard pullRequest={chatPullRequest} />
    ) : (
        <NotPushedLine />
    )

    const isWorking = isGenerating || isApplyingEdit
    const plan = React.useMemo(() => planProgress(latestPlan(messages)), [messages])
    // R1-A: a free plan's steps wait for a paid run, so its strip stays after the run
    const isPlanReady = Boolean(keepPlan && !isWorking && plan && plan.done === 0)
    const showPlanStrip = Boolean(isWorking && plan && !plan.allDone) || isPlanReady
    const showSkeleton = isOpening && !isGenerating

    // a message sent from this tab rises from the box once. Rows are counted by their place
    // among the user's messages: the server's copy (a new id) must not rise again
    const risenRef = React.useRef<{ session: string | null | undefined; seen: Set<number> }>({
        session: projectId,
        seen: new Set(),
    })
    if (risenRef.current.session !== projectId) {
        risenRef.current = { session: projectId, seen: new Set() }
    }
    React.useEffect(() => {
        let ordinal = 0
        for (const row of rows) if (row.type === 'user') risenRef.current.seen.add(ordinal++)
    }, [rows])
    const renderNow = Date.now()
    let userOrdinal = 0

    const messagesList = (
        <div className="flex flex-col gap-3" ref={contentRef}>
            {showSkeleton ? (
                <ChatSkeleton />
            ) : (
                rows.map((row, index) => {
                    if (row.type === 'user') {
                        const ordinal = userOrdinal++
                        const sentAt = parseTime(row.message.createdAt)
                        const rise =
                            !risenRef.current.seen.has(ordinal) &&
                            sentAt !== null &&
                            renderNow - sentAt < 2000
                        // more room above a message than under it: each one sits with its answer
                        return (
                            <div
                                key={row.key}
                                className={cn(index > 0 && 'mt-3')}
                                {...{ [USER_MESSAGE_ATTR]: firstLine(row.message.content) }}
                            >
                                <ChatMessage
                                    content={row.message.content}
                                    attachments={row.message.attachments}
                                    review={row.message.review}
                                    rise={rise}
                                    createdAt={row.message.createdAt}
                                />
                            </div>
                        )
                    }
                    if (row.type === 'notice') {
                        // LN4-B: a grey row at the left, in the look of the step rows
                        return (
                            <div key={row.key} data-testid="chat-notice" className="pl-1">
                                <NoticeRow label={row.text} />
                            </div>
                        )
                    }
                    const facts = turnFacts.get(row.key)
                    return (
                        <React.Fragment key={row.key}>
                            <AssistantTurn
                                messages={row.messages}
                                live={index === liveTurnIndex}
                                planOpenBefore={facts?.planOpenBefore ?? false}
                                promptCreatedAt={facts?.promptCreatedAt}
                                finishesPlan={facts?.finishesPlan ?? false}
                                sessionId={projectId}
                                onRetry={
                                    index === lastTurnIndex && !isWorking ? handleRetry : undefined
                                }
                                onSend={
                                    index === lastTurnIndex && !isWorking ? handleSend : undefined
                                }
                            />
                            {pullRequestAfterRow &&
                                row.key === pullRequestAnchor &&
                                pullRequestCard}
                        </React.Fragment>
                    )
                })
            )}
            {/* LH1-E: the session's app runs: one row after the last turn, over the live line */}
            {!showSkeleton && lastTurnIndex >= 0 && <AppRunningRow sessionId={projectId} />}
            {isGenerating && !showSkeleton && (
                <LiveLine
                    blocks={streamsHere ? (liveMessage?.blocks ?? EMPTY_BLOCKS) : null}
                    statusMessage={streamsHere ? liveMessage?.statusMessage : undefined}
                    statusSetAt={streamsHere ? liveMessage?.statusSetAt : undefined}
                    turnStartedAt={turnStartedAt}
                    agentStartedAt={streamsHere ? liveMessage?.agentStartedAt : undefined}
                    modelAliveAt={streamsHere ? liveMessage?.modelAliveAt : undefined}
                    startStep={startStep}
                />
            )}
            {!showSkeleton && !pullRequestAfterRow && pullRequestCard}
            {/* a session paused at a spend limit asks "Continue?" here (#638) */}
            {projectId && isAuthenticated && (
                <SpendLimitQuestionCard sessionId={projectId} isRunning={isGenerating} />
            )}
        </div>
    )

    // the box takes a new message while December works (#637): it is queued or sent now.
    // the stop button ends the run; the session and its files stay
    const promptInput = (
        <div className="relative">
            {!shouldAutoScroll && (farFromBottom || (hasNewActivity && isGenerating)) && (
                <button
                    type="button"
                    onClick={jumpToLatest}
                    aria-label="Jump to latest"
                    data-jump-latest
                    className="absolute bottom-full right-1 z-40 mb-2 grid h-[30px] w-[30px] place-items-center rounded-full border border-[#2E2D2C] bg-[#1E1E1E] text-[#EDEDEF] shadow-lg shadow-black/40 cursor-pointer hover:bg-[#252525] transition-colors animate-chat-row-in"
                >
                    <ArrowDown size={14} strokeWidth={2} aria-hidden="true" />
                    {hasNewActivity && isGenerating && (
                        <span
                            aria-hidden="true"
                            className="absolute -top-px -right-px h-1 w-1 rounded-full border-2 border-[#141414] bg-[#87B2F4] box-content"
                        />
                    )}
                </button>
            )}
            <QueuedMessages sessionId={projectId} isWorking={isWorking} />
            {/* MB5-B: the agent uses the computer; phones only (the hidden desktop chat of a
                phone page does not show it). It sits over the notice and the plan, which are
                joined to the box */}
            {mode === 'mobile' && (
                <ComputerChatLine sessionId={projectId} isGenerating={isGenerating} />
            )}
            {/* a notice and the plan sit on the box like the strip under the Home box: their
                bottom edge tucks behind its top */}
            {!isPlanReady && notice}
            {showPlanStrip && plan && <PlanStrip progress={plan} ready={isPlanReady} />}
            <div>
                <DraftPromptInput
                    value={editPrompt}
                    onChange={setEditPrompt}
                    onSubmit={handleSubmit}
                    sessionId={projectId}
                    isGenerating={isGenerating}
                    isApplyingEdit={isApplyingEdit}
                    isAuthenticated={isAuthenticated}
                    onOpenAuth={onOpenAuth}
                    onStop={handleStop}
                    isStopping={isStopping}
                />
            </div>
        </div>
    )

    if (mode === 'mobile') {
        return (
            <div className="h-full bg-[#141414] flex flex-col overflow-hidden font-sans min-h-0">
                <div
                    ref={scrollContainerRef}
                    onScroll={handleScroll}
                    className="flex-1 overflow-y-auto overflow-x-hidden p-3.5 space-y-4 chat-scrollbar"
                >
                    {messagesList}
                </div>

                {/* R1-A: the box stays over the iPhone home bar when December is installed */}
                <div className="shrink-0 bg-[#141414] pt-2 px-2.5 pb-[max(10px,env(safe-area-inset-bottom))]">
                    {promptInput}
                </div>
            </div>
        )
    }

    return (
        <aside
            className={cn(
                'h-full bg-[#141414] flex flex-col overflow-hidden shrink-0 z-20 font-sans border-r-0',
                // WK2-B: the width and its limit move together, so the chat slides to the
                // full width and back while the workspace panel fades
                isMounted &&
                    !isDragging &&
                    'transition-[width,max-width] duration-200 ease-out motion-reduce:transition-none',
                isCollapsed
                    ? 'w-0 border-r-0'
                    : isPreviewCollapsed
                      ? 'border-r-0'
                      : 'w-full absolute md:relative inset-0 md:inset-auto'
            )}
            style={
                isCollapsed
                    ? undefined
                    : isPreviewCollapsed
                      ? { width: '100%', maxWidth: '100%' }
                      : customWidth
                        ? { width: `${customWidth}px`, maxWidth: '55%' }
                        : { width: '45%', maxWidth: '55%' }
            }
        >
            {header}
            <div className="flex-1 flex flex-col overflow-hidden w-full relative">
                {/* the ruler sits on the right edge of the messages, centred between the
                    header and the box; the native bar hides while it shows */}
                <div className="relative flex-1 min-h-0 flex flex-col">
                    <div
                        ref={scrollContainerRef}
                        onScroll={handleScroll}
                        className={cn(
                            'relative flex-1 overflow-y-auto overflow-x-hidden p-5 space-y-4 chat-scrollbar',
                            isRulerShown && 'no-scrollbar pr-6'
                        )}
                    >
                        <div
                            className={cn(
                                'w-full space-y-4',
                                isPreviewCollapsed && 'max-w-xl mx-auto px-2 md:px-0'
                            )}
                        >
                            {messagesList}
                        </div>
                    </div>
                    <ChatScrollRuler
                        scrollRef={scrollContainerRef}
                        contentRef={contentRef}
                        onShownChange={setIsRulerShown}
                    />
                </div>

                <div className="shrink-0 bg-[#141414] pt-3 pl-2.5 pr-2.5 pb-2.5">
                    <div className={cn('w-full', isPreviewCollapsed && 'max-w-xl mx-auto')}>
                        {promptInput}
                    </div>
                </div>
            </div>
        </aside>
    )
}
