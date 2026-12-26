import { useQueryClient } from '@tanstack/react-query'
import React from 'react'

import { MergeBox } from './MergeBox'
import {
    Avatar,
    FixButton,
    WriteError,
    buttonClass,
    cardClass,
    isSendKey,
    smallButtonClass,
    textAreaClass,
} from './PullRequestParts'
import { ReviewThread } from './ReviewThread'

import type {
    PrCheck,
    PrTimelineEvent,
    PullRequestDetail,
    PullRequestTimeline,
    TimelineItem,
} from '@/features/pullrequests/types'

import { useAppStore } from '@/app/store'
import { ReplyMarkdown } from '@/features/chat/components/ReplyMarkdown'
import {
    usePullRequestTarget,
    usePullRequestWrite,
    writeErrorOf,
} from '@/features/preview/hooks/usePullRequestReview'
import { actorName, buildFixPrompt, checkOutcome } from '@/features/preview/lib/pullRequestReview'
import { pullRequestReviewAPI } from '@/features/pullrequests/api/pullRequestReview'
import { RelativeTime } from '@/features/sessions/components/ListParts'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { useDelayedFlag } from '@/shared/lib/useDelayedFlag'
import { cn } from '@/shared/lib/utils'

const REVIEW_WORDS = {
    approved: 'approved these changes',
    changes_requested: 'requested changes',
    commented: 'reviewed',
    dismissed: 'reviewed (dismissed)',
} as const

const EVENT_WORDS: Record<PrTimelineEvent, string> = {
    merged: 'merged this pull request',
    closed: 'closed this pull request',
    reopened: 'reopened this pull request',
    ready_for_review: 'marked this pull request as ready for review',
    converted_to_draft: 'marked this pull request as draft',
    force_pushed: 'force-pushed the branch',
    head_ref_deleted: 'deleted the branch',
}

const EVENT_DOTS: Partial<Record<PrTimelineEvent, string>> = {
    merged: 'bg-[#C084FC]',
    closed: 'bg-[#F87171]',
    reopened: 'bg-[#4ADE80]',
}

const cardHeadClass =
    'flex items-center gap-2 border-b border-[#262626] px-3 py-[9px] text-[12.5px] text-[#8E8D8C]'

/** a grey line of the timeline: a push, a merge, a close */
const EventRow: React.FC<{
    dot?: string
    children: React.ReactNode
    right?: React.ReactNode
}> = ({ dot, children, right }) => (
    <div className="flex items-center gap-2 pl-1.5 text-[12.5px] text-[#8E8D8C]">
        <span className={cn('h-[7px] w-[7px] shrink-0 rounded-full', dot ?? 'bg-[#555]')} />
        <span className="min-w-0 flex-1">{children}</span>
        {right}
    </div>
)

const Name: React.FC<{ children: React.ReactNode; className?: string }> = ({
    children,
    className,
}) => <span className={cn('font-medium text-[#D6D5D4]', className)}>{children}</span>

export interface ConversationViewProps {
    sessionId: string
    detail: PullRequestDetail
    timeline: PullRequestTimeline | undefined
    timelineLoading: boolean
    timelineError: boolean
    onRetryTimeline: () => void
    checks: PrCheck[] | undefined
    onSendToChat?: (text: string) => Promise<boolean>
    /** the phone opens the merge box in a sheet while the pull request is open */
    showMergeBox: boolean
    commentBoxRef?: React.Ref<HTMLTextAreaElement>
}

/**
 * Conversation (M1): the description, then the timeline (pushes, reviews with their line
 * threads, comments, events), failed checks, the merge box, and the comment box.
 */
export const ConversationView: React.FC<ConversationViewProps> = ({
    sessionId,
    detail,
    timeline,
    timelineLoading,
    timelineError,
    onRetryTimeline,
    checks,
    onSendToChat,
    showMergeBox,
    commentBoxRef,
}) => {
    const { viewer } = detail
    const showSkeleton = useDelayedFlag(timelineLoading, 200)
    const [comment, setComment] = React.useState('')
    const queryClient = useQueryClient()
    const target = usePullRequestTarget(sessionId)
    const commentWrite = usePullRequestWrite(sessionId, (body: string) =>
        pullRequestReviewAPI.comment(target, { body })
    )
    const closeWrite = usePullRequestWrite(sessionId, () =>
        pullRequestReviewAPI.setState(target, 'closed')
    )
    const failedChecks = (checks ?? []).filter((check) => checkOutcome(check) === 'failed')
    const isOpen = detail.state === 'open' || detail.state === 'draft'

    const threadProps = {
        sessionId,
        number: detail.number,
        headRef: detail.headRef,
        canWrite: viewer.canWrite,
        onSendToChat,
    }

    const renderItem = (item: TimelineItem) => {
        switch (item.kind) {
            case 'comment':
                return (
                    <div key={item.id} data-testid="timeline-comment" className={cardClass}>
                        <div className={cardHeadClass}>
                            <Avatar actor={item.comment.author} />
                            <Name className="text-[#EDEDEF]">{actorName(item.comment.author)}</Name>
                            <span>commented</span>
                            <span>·</span>
                            <RelativeTime iso={item.createdAt} />
                        </div>
                        <div className="px-3 py-2.5 [&_p]:text-[13.5px]">
                            <ReplyMarkdown content={item.comment.body} />
                        </div>
                    </div>
                )
            case 'review': {
                const count = item.threads.reduce((sum, thread) => sum + thread.comments.length, 0)
                return (
                    <div key={item.id} data-testid="timeline-review" className={cardClass}>
                        <div
                            className={cn(
                                cardHeadClass,
                                !item.body && item.threads.length === 0 && 'border-b-0'
                            )}
                        >
                            <Avatar actor={item.author} />
                            <Name className="text-[#EDEDEF]">{actorName(item.author)}</Name>
                            <span
                                className={cn(
                                    item.state === 'approved' && 'text-[#4ADE80]',
                                    item.state === 'changes_requested' && 'text-[#F87171]'
                                )}
                            >
                                {REVIEW_WORDS[item.state]}
                            </span>
                            {count > 0 && (
                                <>
                                    <span>·</span>
                                    <span>
                                        {count} {count === 1 ? 'comment' : 'comments'}
                                    </span>
                                </>
                            )}
                            <span>·</span>
                            <RelativeTime iso={item.createdAt} />
                        </div>
                        {item.body && (
                            <div className="px-3 py-2.5 [&_p]:text-[13.5px]">
                                <ReplyMarkdown content={item.body} />
                            </div>
                        )}
                        {item.threads.map((thread) => (
                            <ReviewThread key={thread.id} thread={thread} {...threadProps} />
                        ))}
                    </div>
                )
            }
            case 'commits':
                return (
                    <EventRow
                        key={item.id}
                        right={
                            <span className="font-mono text-[11.5px] text-[#6E6D6C]">
                                {item.lastSha.slice(0, 7)}
                            </span>
                        }
                    >
                        <Name>
                            {item.count} {item.count === 1 ? 'commit' : 'commits'}
                        </Name>{' '}
                        pushed by {actorName(item.author)}
                    </EventRow>
                )
            case 'event':
                return (
                    <EventRow
                        key={item.id}
                        dot={EVENT_DOTS[item.event]}
                        right={
                            <span className="text-[11.5px] text-[#6E6D6C]">
                                <RelativeTime iso={item.createdAt} />
                            </span>
                        }
                    >
                        <Name>{actorName(item.actor)}</Name> {EVENT_WORDS[item.event]}
                    </EventRow>
                )
            default:
                return null
        }
    }

    const sendComment = () => {
        const body = comment.trim()
        if (!body) return
        commentWrite.mutate(body, { onSuccess: () => setComment('') })
    }

    return (
        <div data-testid="pr-conversation" className="flex flex-col gap-3">
            <div className={cardClass}>
                <div className={cardHeadClass}>
                    <Avatar actor={detail.author} />
                    <Name className="text-[#EDEDEF]">{actorName(detail.author)}</Name>
                    <span>opened this pull request</span>
                </div>
                <div className="px-3 py-2.5 [&_p]:text-[13.5px]">
                    {detail.body.trim() ? (
                        <ReplyMarkdown content={detail.body} />
                    ) : (
                        <span className="text-[13px] text-[#8E8D8C]">No description</span>
                    )}
                </div>
            </div>

            {timeline ? (
                timeline.items.map(renderItem)
            ) : timelineError ? (
                <EventRow
                    right={
                        <button
                            type="button"
                            onClick={onRetryTimeline}
                            className={smallButtonClass}
                        >
                            Try again
                        </button>
                    }
                >
                    Could not load the timeline
                </EventRow>
            ) : showSkeleton ? (
                <div data-testid="timeline-skeleton" className="flex flex-col gap-2 py-1">
                    <Skeleton className="h-[10px] w-[42%] rounded-[5px]" />
                    <Skeleton className="h-[10px] w-[78%] rounded-[5px]" />
                    <Skeleton className="h-[10px] w-[60%] rounded-[5px]" />
                </div>
            ) : null}

            {failedChecks.length > 0 && (
                <EventRow
                    dot="bg-[#F87171]"
                    right={
                        <FixButton
                            onSendToChat={onSendToChat}
                            buildText={() =>
                                buildFixPrompt({
                                    number: detail.number,
                                    headRef: detail.headRef,
                                    request: { kind: 'checks', checks: failedChecks },
                                })
                            }
                        />
                    }
                >
                    {failedChecks.length === 1 ? (
                        <Name className="text-[#F87171]">{failedChecks[0]!.name}</Name>
                    ) : (
                        <Name className="text-[#F87171]">{failedChecks.length} checks</Name>
                    )}{' '}
                    failed on <span className="font-mono">{detail.headSha.slice(0, 7)}</span>
                </EventRow>
            )}

            {showMergeBox && (
                <MergeBox
                    sessionId={sessionId}
                    detail={detail}
                    timeline={timeline}
                    checks={checks}
                    onSendToChat={onSendToChat}
                />
            )}

            <div className="flex flex-col gap-2 rounded-[10px] border border-[#333] p-2.5">
                <textarea
                    ref={commentBoxRef}
                    aria-label="Leave a comment"
                    placeholder="Leave a comment"
                    rows={3}
                    disabled={!viewer.canWrite}
                    value={comment}
                    onChange={(event) => setComment(event.target.value)}
                    onKeyDown={(event) => {
                        // review R3: this comment goes to the host at once, so plain Enter
                        // stays a new line; Ctrl or Cmd with Enter sends
                        if (isSendKey(event)) {
                            event.preventDefault()
                            if (!commentWrite.isPending) sendComment()
                        }
                    }}
                    className={cn(textAreaClass, 'border-0 px-1 py-1 focus:border-0')}
                />
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                    <WriteError
                        message={writeErrorOf(commentWrite.error) ?? writeErrorOf(closeWrite.error)}
                    />
                    {isOpen && (
                        <button
                            type="button"
                            onClick={() =>
                                closeWrite.mutate(undefined, {
                                    onSuccess: () => {
                                        const store = useAppStore.getState()
                                        if (store.pullRequest?.prNumber === detail.number) {
                                            store.setPullRequest({
                                                ...store.pullRequest,
                                                state: 'closed',
                                            })
                                        }
                                        void queryClient.invalidateQueries({
                                            queryKey: ['session', sessionId],
                                        })
                                    },
                                })
                            }
                            disabled={!viewer.canWrite || closeWrite.isPending}
                            className={buttonClass}
                        >
                            {closeWrite.isPending ? 'Closing…' : 'Close pull request'}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={sendComment}
                        disabled={!viewer.canWrite || !comment.trim() || commentWrite.isPending}
                        className={buttonClass}
                    >
                        {commentWrite.isPending ? 'Commenting…' : 'Comment'}
                    </button>
                </div>
            </div>
        </div>
    )
}
