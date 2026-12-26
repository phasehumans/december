import React from 'react'

import {
    RadioMark,
    SEND_TO_CHAT_ERROR,
    WriteError,
    smallButtonClass,
    smallPrimaryButtonClass,
    textAreaClass,
} from './PullRequestParts'

import type { PendingComments } from '@/features/preview/hooks/usePullRequestReview'
import type { PullRequestDetail, ReviewEvent } from '@/features/pullrequests/types'

import {
    usePullRequestTarget,
    usePullRequestWrite,
    writeErrorOf,
} from '@/features/preview/hooks/usePullRequestReview'
import { buildFixPrompt } from '@/features/preview/lib/pullRequestReview'
import { pullRequestReviewAPI } from '@/features/pullrequests/api/pullRequestReview'
import { cn } from '@/shared/lib/utils'

const EVENTS: { value: ReviewEvent; label: string }[] = [
    { value: 'COMMENT', label: 'Comment' },
    { value: 'APPROVE', label: 'Approve' },
    { value: 'REQUEST_CHANGES', label: 'Request changes' },
]

/** GitHub's rule, as one grey line: the author can not approve or ask for changes */
export const OWN_PULL_REQUEST_LINE = 'GitHub does not let the author approve or request changes.'

/**
 * Finish your review (M5): a comment, Comment / Approve / Request changes, Submit review
 * (the pending line comments go with it), and Send to December (the pending comments go to
 * this session's chat as one message instead).
 */
export const ReviewPanel: React.FC<{
    sessionId: string
    detail: PullRequestDetail
    /** the head the shown diff was read at: the review's line comments are anchored to it */
    commitId: string
    pending: PendingComments
    onSendToChat?: (text: string) => Promise<boolean>
    onDone: () => void
    className?: string
}> = ({ sessionId, detail, commitId, pending, onSendToChat, onDone, className }) => {
    const { viewer } = detail
    const [body, setBody] = React.useState('')
    const [event, setEvent] = React.useState<ReviewEvent>('COMMENT')
    const shownEvent = !viewer.canApprove && event !== 'COMMENT' ? 'COMMENT' : event
    const target = usePullRequestTarget(sessionId)
    const reviewWrite = usePullRequestWrite(sessionId, () =>
        pullRequestReviewAPI.review(target, {
            event: shownEvent,
            ...(body.trim() ? { body: body.trim() } : {}),
            commitId,
            comments: pending.comments.map(({ path, line, startLine, side, body: text }) => ({
                path,
                line,
                ...(startLine && startLine !== line ? { startLine } : {}),
                side,
                body: text,
            })),
        })
    )
    // GitHub wants a comment or line comments for Comment and Request changes
    const hasContent = Boolean(body.trim()) || pending.comments.length > 0
    const canSubmit =
        viewer.canWrite && !reviewWrite.isPending && (shownEvent === 'APPROVE' || hasContent)

    const submit = () =>
        reviewWrite.mutate(undefined, {
            onSuccess: () => {
                pending.clear()
                setBody('')
                onDone()
            },
        })

    // review R4: off while it sends (two fast clicks send one message), and a red line when
    // the send fails
    const [isSending, setIsSending] = React.useState(false)
    const [sendError, setSendError] = React.useState<string | null>(null)
    const sendingRef = React.useRef(false)
    const sendToDecember = async () => {
        if (!onSendToChat || pending.comments.length === 0 || sendingRef.current) return
        sendingRef.current = true
        setIsSending(true)
        setSendError(null)
        let sent = false
        try {
            sent = await onSendToChat(
                buildFixPrompt({
                    number: detail.number,
                    headRef: detail.headRef,
                    request: { kind: 'pending', comments: pending.comments, body },
                })
            )
        } catch (error) {
            console.warn('[ReviewPanel] could not send to the chat', error)
            setSendError(SEND_TO_CHAT_ERROR)
        }
        sendingRef.current = false
        setIsSending(false)
        // nothing went (out of credits, or the send failed): the pending comments stay
        if (!sent) return
        pending.clear()
        setBody('')
        onDone()
    }

    return (
        <div data-testid="review-panel" className={cn('flex flex-col gap-2.5', className)}>
            <div className="text-[13px] font-medium text-[#EDEDEF]">Finish your review</div>
            <textarea
                aria-label="Review comment"
                placeholder="Leave a comment"
                rows={3}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                disabled={!viewer.canWrite}
                className={textAreaClass}
            />
            <div role="radiogroup" aria-label="Review type" className="flex flex-col gap-1.5">
                {EVENTS.map((option) => {
                    const isOff = option.value !== 'COMMENT' && !viewer.canApprove
                    const isOn = shownEvent === option.value
                    return (
                        <button
                            key={option.value}
                            type="button"
                            role="radio"
                            aria-checked={isOn}
                            disabled={isOff || !viewer.canWrite}
                            onClick={() => setEvent(option.value)}
                            className="flex items-center gap-2 text-left text-[13px] text-[#D6D5D4] cursor-pointer disabled:cursor-default disabled:opacity-50"
                        >
                            <RadioMark checked={isOn} />
                            {option.label}
                        </button>
                    )
                })}
            </div>
            {!viewer.canApprove && (
                <div className="text-[12px] text-[#8E8D8C]">{OWN_PULL_REQUEST_LINE}</div>
            )}
            <WriteError message={sendError ?? writeErrorOf(reviewWrite.error)} />
            <div className="flex flex-wrap justify-end gap-1.5">
                {onSendToChat && (
                    <button
                        type="button"
                        onClick={() => void sendToDecember()}
                        disabled={pending.comments.length === 0 || isSending}
                        className={smallButtonClass}
                    >
                        Send to December
                    </button>
                )}
                <button
                    type="button"
                    onClick={submit}
                    disabled={!canSubmit}
                    className={smallPrimaryButtonClass}
                >
                    {reviewWrite.isPending ? 'Submitting…' : 'Submit review'}
                </button>
            </div>
        </div>
    )
}
