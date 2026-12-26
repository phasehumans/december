import { ChevronDown, ChevronRight } from 'lucide-react'
import React from 'react'

import { CodeTokens } from '../ChangesWorkspace'

import {
    Avatar,
    FixButton,
    WriteError,
    isSendKey,
    smallButtonClass,
    smallPrimaryButtonClass,
    textAreaClass,
} from './PullRequestParts'

import type { DiffLine } from '@/features/preview/utils/diffParser'
import type { PrComment, PrThread } from '@/features/pullrequests/types'

import { ReplyMarkdown } from '@/features/chat/components/ReplyMarkdown'
import {
    usePullRequestTarget,
    usePullRequestWrite,
    writeErrorOf,
} from '@/features/preview/hooks/usePullRequestReview'
import { actorName, buildFixPrompt, hunkTail } from '@/features/preview/lib/pullRequestReview'
import { pullRequestReviewAPI } from '@/features/pullrequests/api/pullRequestReview'
import { RelativeTime } from '@/features/sessions/components/ListParts'
import { cn } from '@/shared/lib/utils'

/** one comment: avatar, name, time, the text as markdown */
export const CommentBody: React.FC<{ comment: PrComment; className?: string }> = ({
    comment,
    className,
}) => (
    <div className={cn('flex flex-col gap-1 px-3 py-2.5', className)}>
        <div className="flex items-center gap-2 text-[12px] text-[#8E8D8C]">
            <Avatar actor={comment.author} />
            <span className="font-medium text-[#EDEDEF]">{actorName(comment.author)}</span>
            <RelativeTime iso={comment.createdAt} />
        </div>
        <div className="text-[13px] [&_p]:text-[13px]">
            <ReplyMarkdown content={comment.body} />
        </div>
    </div>
)

/** one line of a thread's hunk: one line number (the side the thread is on), then the code */
const HunkLine: React.FC<{ line: DiffLine; side: 'LEFT' | 'RIGHT'; highlighted: boolean }> = ({
    line,
    side,
    highlighted,
}) => {
    const isAdded = line.type === 'added'
    const isDeleted = line.type === 'deleted'
    const number = side === 'LEFT' || isDeleted ? line.oldLine : line.newLine
    return (
        <div
            data-testid={highlighted ? 'thread-line-highlighted' : 'thread-line'}
            className={cn(
                'flex items-stretch font-mono text-[12px] leading-[1.65] text-[#E6E4E3] whitespace-pre',
                isDeleted ? 'bg-[#382222]' : isAdded ? 'bg-[#1D3027]' : 'bg-[#1F1F1F]',
                highlighted && 'outline outline-1 -outline-offset-1 outline-[#4a4a4a]'
            )}
        >
            <span
                className={cn(
                    'w-[3px] shrink-0',
                    isAdded ? 'bg-[#4ADE80]' : isDeleted ? 'bg-[#F87171]' : 'bg-transparent'
                )}
            />
            <span className="w-[40px] shrink-0 select-none pr-2 text-right text-[#6E6D6C]">
                {number ?? ''}
            </span>
            <span className="flex-1 px-2.5">
                <CodeTokens text={line.content} />
            </span>
        </div>
    )
}

export interface ReviewThreadProps {
    sessionId: string
    thread: PrThread
    number: number
    headRef: string
    canWrite: boolean
    onSendToChat?: (text: string) => Promise<boolean>
    /** in Files changed the thread sits under its line: no file name or hunk */
    inline?: boolean
}

/**
 * A line thread (M1.1): the lines it is on (last 4, the commented one highlighted), its
 * comments, Reply, Resolve and Fix with December. A resolved thread starts folded.
 */
export const ReviewThread: React.FC<ReviewThreadProps> = ({
    sessionId,
    thread,
    number,
    headRef,
    canWrite,
    onSendToChat,
    inline = false,
}) => {
    const [isOpen, setIsOpen] = React.useState(!thread.isResolved)
    const [reply, setReply] = React.useState('')
    const firstComment = thread.comments[0]
    const target = usePullRequestTarget(sessionId)
    const replyWrite = usePullRequestWrite(sessionId, (body: string) =>
        pullRequestReviewAPI.comment(target, {
            body,
            ...(firstComment ? { replyTo: firstComment.databaseId } : {}),
        })
    )
    const resolveWrite = usePullRequestWrite(sessionId, (resolved: boolean) =>
        pullRequestReviewAPI.resolveThread(target, thread.id, resolved)
    )
    const tail = React.useMemo(() => hunkTail(thread.diffHunk), [thread.diffHunk])

    const sendReply = () => {
        const body = reply.trim()
        if (!body) return
        replyWrite.mutate(body, { onSuccess: () => setReply('') })
    }

    return (
        <div
            data-testid="review-thread"
            className={cn(
                'overflow-hidden rounded-[8px] border border-[#262626]',
                inline ? 'm-2 bg-[var(--ws-bg,#191919)] font-sans' : 'mx-3 mt-2 mb-3'
            )}
        >
            {(!inline || thread.isResolved) && (
                <button
                    type="button"
                    onClick={() => setIsOpen((open) => !open)}
                    aria-expanded={isOpen}
                    className="flex w-full items-center gap-2 border-b border-[#262626] bg-[#1c1c1c] px-2.5 py-[7px] text-left font-mono text-[12px] text-[#D6D5D4] cursor-pointer"
                >
                    {isOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8E8D8C]" />
                    ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#8E8D8C]" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{inline ? '' : thread.path}</span>
                    {thread.isOutdated && (
                        <span className="font-sans text-[11.5px] text-[#8E8D8C]">Outdated</span>
                    )}
                    {thread.isResolved && (
                        <span className="font-sans text-[11.5px] text-[#8E8D8C]">Resolved</span>
                    )}
                </button>
            )}
            {isOpen && (
                <>
                    {!inline && tail.lines.length > 0 && (
                        <div className="overflow-x-auto chat-scrollbar">
                            <div className="min-w-full w-max">
                                {tail.header && (
                                    <div className="bg-[#1c1c1c] py-[1px] pl-[51px] pr-3 font-mono text-[12px] leading-[1.65] text-[#8E8D8C] whitespace-pre">
                                        {tail.header.content}
                                        {tail.header.section && ` ${tail.header.section}`}
                                    </div>
                                )}
                                {tail.lines.map((line, index) => (
                                    <HunkLine
                                        key={index}
                                        line={line}
                                        side={thread.side}
                                        highlighted={index === tail.lines.length - 1}
                                    />
                                ))}
                            </div>
                        </div>
                    )}
                    {thread.comments.map((comment, index) => (
                        <CommentBody
                            key={comment.id}
                            comment={comment}
                            className={cn(
                                (index > 0 || (!inline && tail.lines.length > 0)) &&
                                    'border-t border-[#262626]'
                            )}
                        />
                    ))}
                    <div className="flex flex-wrap items-start gap-1.5 border-t border-[#262626] bg-[#1c1c1c] px-3 py-2">
                        {canWrite && (
                            <textarea
                                aria-label="Reply"
                                rows={reply ? 3 : 1}
                                value={reply}
                                onChange={(event) => setReply(event.target.value)}
                                onKeyDown={(event) => {
                                    // review R3: Ctrl or Cmd with Enter sends the reply
                                    if (isSendKey(event)) {
                                        event.preventDefault()
                                        if (!replyWrite.isPending) sendReply()
                                    }
                                }}
                                placeholder="Reply"
                                className={cn(textAreaClass, 'min-w-[140px] flex-1 py-1')}
                            />
                        )}
                        {canWrite && reply.trim() && (
                            <button
                                type="button"
                                onClick={sendReply}
                                disabled={replyWrite.isPending}
                                className={smallPrimaryButtonClass}
                            >
                                {replyWrite.isPending ? 'Replying…' : 'Reply'}
                            </button>
                        )}
                        <FixButton
                            onSendToChat={onSendToChat}
                            buildText={() =>
                                buildFixPrompt({
                                    number,
                                    headRef,
                                    request: { kind: 'thread', thread },
                                })
                            }
                        />
                        {canWrite && (
                            <button
                                type="button"
                                onClick={() => resolveWrite.mutate(!thread.isResolved)}
                                disabled={resolveWrite.isPending}
                                className={smallButtonClass}
                            >
                                {thread.isResolved ? 'Unresolve' : 'Resolve'}
                            </button>
                        )}
                        <WriteError
                            message={
                                writeErrorOf(replyWrite.error) ?? writeErrorOf(resolveWrite.error)
                            }
                        />
                    </div>
                </>
            )}
        </div>
    )
}
