import { ChevronDown, ChevronRight, Plus, X } from 'lucide-react'
import React from 'react'

import { dangerTextButtonClass, textButtonClass } from '../changes/CommentBox'
import { CodeTokens } from '../ChangesWorkspace'

import {
    WriteError,
    cardClass,
    smallButtonClass,
    smallPrimaryButtonClass,
    textAreaClass,
} from './PullRequestParts'
import { ReviewPanel } from './ReviewPanel'
import { ReviewThread } from './ReviewThread'

import type { PendingComments } from '@/features/preview/hooks/usePullRequestReview'
import type { PendingComment } from '@/features/preview/lib/pullRequestReview'
import type { DiffLine } from '@/features/preview/utils/diffParser'
import type {
    PrFile,
    PrThread,
    PullRequestDetail,
    PullRequestFiles,
} from '@/features/pullrequests/types'

import {
    usePullRequestTarget,
    usePullRequestWrite,
    writeErrorOf,
} from '@/features/preview/hooks/usePullRequestReview'
import { parseDiffLines, splitFilePath } from '@/features/preview/utils/diffParser'
import { pullRequestReviewAPI } from '@/features/pullrequests/api/pullRequestReview'
import { webLinkOrNull } from '@/features/pullrequests/lib/pullRequests'
import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
import { cn } from '@/shared/lib/utils'

type Side = 'LEFT' | 'RIGHT'

/** the line a comment goes on: a deleted line is on the old side, the rest on the new */
const targetOf = (line: DiffLine): { side: Side; line: number } | null => {
    if (line.type === 'deleted' && line.oldLine) return { side: 'LEFT', line: line.oldLine }
    if ((line.type === 'added' || line.type === 'context') && line.newLine) {
        return { side: 'RIGHT', line: line.newLine }
    }
    return null
}

/** the keys a diff line answers to: a context line is on both sides */
const keysOf = (line: DiffLine): string[] => {
    const keys: string[] = []
    if (line.type !== 'added' && line.oldLine) keys.push(`LEFT:${line.oldLine}`)
    if (line.type !== 'deleted' && line.newLine) keys.push(`RIGHT:${line.newLine}`)
    return keys
}

const TAGS: Partial<Record<PrFile['status'], string>> = {
    added: 'New',
    removed: 'Deleted',
    renamed: 'Renamed',
    copied: 'Copied',
}

interface Draft {
    path: string
    side: Side
    line: number
    startLine?: number
    /** the pending comment being edited */
    editingId?: string
    body: string
}

/**
 * The box of a line comment. Review R3: the keys and the question of the Changes box. Enter
 * adds to the review (Save for an edit), Shift+Enter is a new line, Esc cancels. With typed
 * text, Cancel and Esc ask first: "Discard this comment?".
 */
const DraftBox: React.FC<{
    draft: Draft
    onChange: (body: string) => void
    onCancel: () => void
    onAdd: () => void
    onCommentNow: () => void
    isPosting: boolean
    error: string | null
}> = ({ draft, onChange, onCancel, onAdd, onCommentNow, isPosting, error }) => {
    // the text the box opened with: an edit that changed nothing closes with no question
    const [initial] = React.useState(draft.body)
    const [asking, setAsking] = React.useState(false)
    const ref = React.useRef<HTMLTextAreaElement | null>(null)
    const hasText = Boolean(draft.body.trim())
    const dirty = hasText && draft.body !== initial
    const cancel = () => {
        if (dirty) setAsking(true)
        else onCancel()
    }
    return (
        <div
            data-testid="line-draft"
            className="flex flex-col gap-2 border-y border-[#262626] bg-[var(--ws-bg,#191919)] px-3 py-2.5 font-sans"
        >
            <textarea
                ref={ref}
                aria-label="Line comment"
                placeholder="Leave a comment"
                rows={3}
                autoFocus
                value={draft.body}
                onChange={(event) => {
                    setAsking(false)
                    onChange(event.target.value)
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                        event.preventDefault()
                        event.stopPropagation()
                        if (asking) setAsking(false)
                        else cancel()
                    } else if (
                        event.key === 'Enter' &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                    ) {
                        event.preventDefault()
                        if (hasText) onAdd()
                    }
                }}
                className={textAreaClass}
            />
            {asking ? (
                <div className="flex items-center gap-1">
                    <span className="min-w-0 flex-1 truncate text-[11.5px] text-[#8E8D8C]">
                        {draft.editingId ? 'Discard your edit?' : 'Discard this comment?'}
                    </span>
                    <button
                        type="button"
                        onClick={() => {
                            setAsking(false)
                            ref.current?.focus()
                        }}
                        className={textButtonClass}
                    >
                        Keep
                    </button>
                    <button type="button" onClick={onCancel} className={dangerTextButtonClass}>
                        Discard
                    </button>
                </div>
            ) : (
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                    <WriteError message={error} />
                    <button type="button" onClick={cancel} className={smallButtonClass}>
                        Cancel
                    </button>
                    {!draft.editingId && (
                        <button
                            type="button"
                            onClick={onCommentNow}
                            disabled={!hasText || isPosting}
                            className={smallButtonClass}
                        >
                            {isPosting ? 'Commenting…' : 'Comment now'}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={onAdd}
                        disabled={!hasText}
                        className={smallPrimaryButtonClass}
                    >
                        {draft.editingId ? 'Save' : 'Add to review'}
                    </button>
                </div>
            )}
        </div>
    )
}

const PendingBox: React.FC<{
    comment: PendingComment
    onEdit: () => void
    onDelete: () => void
}> = ({ comment, onEdit, onDelete }) => (
    <div
        data-testid="pending-comment"
        className="flex flex-col gap-1.5 border-y border-[#262626] bg-[var(--ws-bg,#191919)] px-3 py-2.5 font-sans"
    >
        <div className="flex items-center gap-2 text-[12px] text-[#8E8D8C]">
            <span className="h-5 w-5 shrink-0 rounded-full bg-[#2E2E2E]" />
            <span className="font-medium text-[#EDEDEF]">You</span>
            <span>pending</span>
        </div>
        <div className="whitespace-pre-wrap text-[13px] text-[#D6D5D4]">{comment.body}</div>
        <div className="flex justify-end gap-1.5">
            <button type="button" onClick={onEdit} className={smallButtonClass}>
                Edit
            </button>
            <button type="button" onClick={onDelete} className={smallButtonClass}>
                Delete
            </button>
        </div>
    </div>
)

/** one diff line: old and new numbers and the + on hover, like the Changes tab (C9). on a
 *  phone: one number, wrapped lines, and a tap on the number opens a comment (P4) */
const LineRow: React.FC<{
    line: DiffLine
    canComment: boolean
    isSelected: boolean
    isPhone: boolean
    onComment: (shift: boolean) => void
}> = ({ line, canComment, isSelected, isPhone, onComment }) => {
    if (line.type === 'hunk' || line.type === 'note') {
        return (
            <div
                className={cn(
                    'bg-[#1c1c1c] py-[1px] pr-3 font-mono text-[11.5px] leading-[1.9] text-[#8E8D8C]',
                    isPhone
                        ? 'pl-[45px] whitespace-pre-wrap break-words'
                        : 'pl-[107px] whitespace-pre'
                )}
            >
                {line.content}
                {line.section && <span className="text-[#B9B8B6]"> {line.section}</span>}
            </div>
        )
    }
    const isAdded = line.type === 'added'
    const isDeleted = line.type === 'deleted'
    const target = targetOf(line)
    const commentable = canComment && target !== null
    return (
        <div
            data-testid="pr-diff-line"
            className={cn(
                'group relative flex items-stretch font-mono text-[12.5px] leading-[1.65] text-[#E6E4E3]',
                isDeleted ? 'bg-[#382222]' : isAdded ? 'bg-[#1D3027]' : 'bg-[#1F1F1F]',
                isSelected && 'outline outline-1 -outline-offset-1 outline-[#4a4a4a]'
            )}
        >
            <span
                className={cn(
                    'w-[3px] shrink-0',
                    isAdded ? 'bg-[#4ADE80]' : isDeleted ? 'bg-[#F87171]' : 'bg-transparent'
                )}
            />
            {isPhone ? (
                <span
                    role={commentable ? 'button' : undefined}
                    aria-label={
                        commentable && target ? `Comment on line ${target.line}` : undefined
                    }
                    onClick={commentable ? () => onComment(false) : undefined}
                    className={cn(
                        'w-[42px] shrink-0 select-none py-[1px] pr-2 text-right text-[12px] text-[#6E6D6C]',
                        commentable && 'cursor-pointer'
                    )}
                >
                    {isDeleted ? line.oldLine : line.newLine}
                </span>
            ) : (
                <>
                    <span className="w-[42px] shrink-0 select-none py-[1px] pr-2 text-right text-[12px] text-[#6E6D6C]">
                        {isAdded ? '' : line.oldLine}
                    </span>
                    <span className="w-[42px] shrink-0 select-none py-[1px] pr-2 text-right text-[12px] text-[#6E6D6C]">
                        {isDeleted ? '' : line.newLine}
                    </span>
                    {/* the + has its own lane, so it never covers a number */}
                    <span className="relative w-5 shrink-0">
                        {commentable && target && (
                            <button
                                type="button"
                                aria-label={`Comment on line ${target.line}`}
                                onClick={(event) => onComment(event.shiftKey)}
                                className="absolute left-[2px] top-[3px] z-[1] flex h-4 w-4 items-center justify-center rounded-[4px] bg-[#2A2928] text-[#EDEDEF] opacity-0 shadow-[0_0_0_1px_#3A3938] hover:bg-[#363534] active:bg-[#363534] group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                            >
                                <Plus className="h-3 w-3" strokeWidth={2.5} />
                            </button>
                        )}
                    </span>
                </>
            )}
            <span
                className={cn(
                    'flex-1 min-w-0 py-[1px] select-text',
                    isPhone ? 'px-3 whitespace-pre-wrap break-words' : 'pr-3 whitespace-pre'
                )}
            >
                <CodeTokens text={line.content} />
            </span>
        </div>
    )
}

export interface FilesViewProps {
    sessionId: string
    detail: PullRequestDetail
    files: PullRequestFiles
    threads: PrThread[]
    /** one commit's diff (C8-A): no threads or line comments */
    commitSha: string | null
    onClearCommit: () => void
    pending: PendingComments
    onSendToChat?: (text: string) => Promise<boolean>
    isPhone: boolean
}

/**
 * Files changed (M4): the Changes tab rows and colours, no file tree. Old and new line
 * numbers, line threads under their line, and line comments that collect into one review.
 */
export const FilesView: React.FC<FilesViewProps> = ({
    sessionId,
    detail,
    files,
    threads,
    commitSha,
    onClearCommit,
    pending,
    onSendToChat,
    isPhone,
}) => {
    const { viewer } = detail
    const isCommitMode = Boolean(commitSha)
    const canComment = !isCommitMode && viewer.canWrite
    const [expanded, setExpanded] = React.useState<Record<string, boolean>>({})
    const [draft, setDraft] = React.useState<Draft | null>(null)
    const [isReviewOpen, setIsReviewOpen] = React.useState(false)
    const reviewRef = React.useRef<HTMLSpanElement | null>(null)

    // the popover closes on a click outside it or Escape
    React.useEffect(() => {
        if (!isReviewOpen) return
        const onDown = (event: MouseEvent) => {
            if (!reviewRef.current?.contains(event.target as Node)) setIsReviewOpen(false)
        }
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setIsReviewOpen(false)
        }
        document.addEventListener('mousedown', onDown)
        document.addEventListener('keydown', onKey)
        return () => {
            document.removeEventListener('mousedown', onDown)
            document.removeEventListener('keydown', onKey)
        }
    }, [isReviewOpen])

    const target = usePullRequestTarget(sessionId)
    const commentNowWrite = usePullRequestWrite(sessionId, (input: Draft) =>
        pullRequestReviewAPI.review(target, {
            event: 'COMMENT',
            commitId: files.headSha ?? detail.headSha,
            comments: [
                {
                    path: input.path,
                    line: input.line,
                    ...(input.startLine && input.startLine !== input.line
                        ? { startLine: input.startLine }
                        : {}),
                    side: input.side,
                    body: input.body.trim(),
                },
            ],
        })
    )

    const threadsByFile = React.useMemo(() => {
        const map = new Map<string, Map<string, PrThread[]>>()
        if (isCommitMode) return map
        for (const thread of threads) {
            if (thread.line === null) continue
            const byLine = map.get(thread.path) ?? new Map<string, PrThread[]>()
            const key = `${thread.side}:${thread.line}`
            byLine.set(key, [...(byLine.get(key) ?? []), thread])
            map.set(thread.path, byLine)
        }
        return map
    }, [threads, isCommitMode])

    const openComment = (path: string, line: DiffLine, shift: boolean) => {
        const target = targetOf(line)
        if (!target) return
        setDraft((prev) => {
            // shift-click a second + extends the open comment to a range
            if (
                shift &&
                prev &&
                !prev.editingId &&
                prev.path === path &&
                prev.side === target.side &&
                prev.line !== target.line
            ) {
                const start = Math.min(prev.startLine ?? prev.line, target.line)
                const end = Math.max(prev.startLine ?? prev.line, prev.line, target.line)
                return { ...prev, startLine: start, line: end }
            }
            return { path, side: target.side, line: target.line, body: '' }
        })
    }

    const saveDraft = () => {
        if (!draft || !draft.body.trim()) return
        if (draft.editingId) pending.edit(draft.editingId, draft.body.trim())
        else {
            pending.add({
                path: draft.path,
                side: draft.side,
                line: draft.line,
                ...(draft.startLine ? { startLine: draft.startLine } : {}),
                body: draft.body.trim(),
            })
        }
        setDraft(null)
    }

    const commentNow = () => {
        if (!draft || !draft.body.trim()) return
        commentNowWrite.mutate(draft, { onSuccess: () => setDraft(null) })
    }

    const totals = files.files.reduce(
        (sum, file) => ({
            additions: sum.additions + file.additions,
            deletions: sum.deletions + file.deletions,
        }),
        { additions: 0, deletions: 0 }
    )
    const filesUrl = webLinkOrNull(detail.htmlUrl)

    const renderFile = (file: PrFile, index: number) => {
        const isOpen = expanded[file.path] ?? true
        const { directory, fileName } = splitFilePath(file.path)
        const tag = TAGS[file.status]
        const isLast = index === files.files.length - 1
        return (
            <div key={file.path} data-testid={`pr-file-${file.path}`}>
                <div
                    className={cn(
                        'flex min-h-[38px] items-center gap-2.5 px-3 py-2 select-none',
                        (!isLast || isOpen) && 'border-b border-[#262626]'
                    )}
                >
                    <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setExpanded((prev) => ({ ...prev, [file.path]: !isOpen }))}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                    >
                        {isOpen ? (
                            <ChevronDown className="h-4 w-4 shrink-0 text-[#EDEDED]" />
                        ) : (
                            <ChevronRight className="h-4 w-4 shrink-0 text-[#8E8D8C]" />
                        )}
                        <span
                            className={cn(
                                'flex min-w-0 flex-1',
                                isPhone ? 'flex-col gap-0.5' : 'items-center gap-2.5'
                            )}
                        >
                            <span className="flex min-w-0 items-center gap-2">
                                <span className="truncate text-[13.5px] text-[#EDEDEF]">
                                    {fileName}
                                </span>
                                {tag && (
                                    <span className="shrink-0 rounded-[4px] bg-[#262626] px-1.5 py-[1px] text-[10.5px] font-medium text-[#C4C3C2]">
                                        {tag}
                                    </span>
                                )}
                            </span>
                            {directory && (
                                <span className="truncate text-[13px] text-[#8E8D8C]">
                                    {directory}
                                </span>
                            )}
                        </span>
                    </button>
                    <span className="flex shrink-0 items-center gap-1 font-mono text-[12.5px] font-medium">
                        {/* review R11: a zero count is not shown, as in Changes */}
                        {file.additions > 0 && (
                            <span className="text-[#4ADE80]">+{file.additions}</span>
                        )}
                        {file.deletions > 0 && (
                            <span className="text-[#F87171]">-{file.deletions}</span>
                        )}
                    </span>
                </div>
                {isOpen && (
                    <div className={cn('bg-[#1F1F1F]', !isLast && 'border-b border-[#262626]')}>
                        {file.patch === null ? (
                            <div className="flex items-center gap-2 py-2 pl-11 pr-4 font-sans text-[12px] text-[#8E8D8C]">
                                <span>Too large to show here</span>
                                {filesUrl && (
                                    <a
                                        href={`${filesUrl}/files`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-[#D6D5D4] hover:text-white"
                                    >
                                        Open on GitHub
                                    </a>
                                )}
                            </div>
                        ) : (
                            <FileLines
                                file={file}
                                canComment={canComment}
                                isPhone={isPhone}
                                threads={threadsByFile.get(file.path)}
                                pending={pending.comments.filter((c) => c.path === file.path)}
                                draft={draft?.path === file.path ? draft : null}
                                onComment={(line, shift) => openComment(file.path, line, shift)}
                                renderThread={(thread) => (
                                    <ReviewThread
                                        key={thread.id}
                                        inline
                                        sessionId={sessionId}
                                        thread={thread}
                                        number={detail.number}
                                        headRef={detail.headRef}
                                        canWrite={viewer.canWrite}
                                        onSendToChat={onSendToChat}
                                    />
                                )}
                                renderPending={(comment) => (
                                    <PendingBox
                                        key={comment.id}
                                        comment={comment}
                                        onEdit={() =>
                                            setDraft({
                                                path: comment.path,
                                                side: comment.side,
                                                line: comment.line,
                                                startLine: comment.startLine,
                                                editingId: comment.id,
                                                body: comment.body,
                                            })
                                        }
                                        onDelete={() => pending.remove(comment.id)}
                                    />
                                )}
                                renderDraft={(current) => (
                                    <DraftBox
                                        // a new box for an edit: it starts from that text
                                        key={current.editingId ?? 'new'}
                                        draft={current}
                                        onChange={(body) =>
                                            setDraft((prev) => (prev ? { ...prev, body } : prev))
                                        }
                                        onCancel={() => setDraft(null)}
                                        onAdd={saveDraft}
                                        onCommentNow={commentNow}
                                        isPosting={commentNowWrite.isPending}
                                        error={writeErrorOf(commentNowWrite.error)}
                                    />
                                )}
                            />
                        )}
                    </div>
                )}
            </div>
        )
    }

    return (
        <div data-testid="pr-files" className="flex flex-col">
            <div className="mb-2.5 flex flex-wrap items-center gap-2.5 text-[12px] text-[#8E8D8C]">
                <span className="font-medium text-[#EDEDEF]">
                    {files.files.length} {files.files.length === 1 ? 'file' : 'files'}
                </span>
                <span className="font-mono text-[#4ADE80]">+{totals.additions}</span>
                <span className="font-mono text-[#F87171]">-{totals.deletions}</span>
                {commitSha && (
                    <span className="inline-flex items-center gap-1 rounded-[6px] border border-[#333] py-[1px] pl-2 pr-1 text-[#D6D5D4]">
                        Commit <span className="font-mono">{commitSha.slice(0, 7)}</span>
                        <button
                            type="button"
                            aria-label="Show all commits"
                            onClick={onClearCommit}
                            className={cn(
                                iconButtonClass,
                                'h-5 w-5 text-[#8E8D8C] hover:text-white'
                            )}
                        >
                            <X className="h-3 w-3" />
                        </button>
                    </span>
                )}
                <span className="flex-1" />
                {!isPhone && (
                    <span ref={reviewRef} className="relative">
                        <button
                            type="button"
                            aria-expanded={isReviewOpen}
                            onClick={() => setIsReviewOpen((open) => !open)}
                            className={cn(
                                smallPrimaryButtonClass,
                                'inline-flex items-center gap-1.5'
                            )}
                        >
                            {/* review R11: "Review 3", as in Changes */}
                            Review
                            {pending.comments.length > 0 && <span>{pending.comments.length}</span>}
                        </button>
                        {isReviewOpen && (
                            // review R8: the open motion of the menus
                            <div className="absolute right-0 top-[34px] z-20 w-[360px] rounded-xl border border-[#2E2D2C] bg-[#1E1E1E] p-3 shadow-2xl font-sans text-left origin-top-right animate-popover-in">
                                <ReviewPanel
                                    sessionId={sessionId}
                                    detail={detail}
                                    commitId={files.headSha ?? detail.headSha}
                                    pending={pending}
                                    onSendToChat={onSendToChat}
                                    onDone={() => setIsReviewOpen(false)}
                                />
                            </div>
                        )}
                    </span>
                )}
            </div>
            {files.truncated && filesUrl && (
                <div className="mb-2.5 text-[12px] text-[#8E8D8C]">
                    Showing the first {files.files.length} files.{' '}
                    <a
                        href={`${filesUrl}/files`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#D6D5D4] hover:text-white"
                    >
                        Open on GitHub
                    </a>
                </div>
            )}
            {files.files.length === 0 ? (
                <div className="py-6 text-center text-[13px] text-[#8E8D8C]">No files changed</div>
            ) : (
                <div className={cn(cardClass, 'overflow-hidden')}>
                    {files.files.map(renderFile)}
                </div>
            )}
        </div>
    )
}

/**
 * The lines of one file. Threads, pending comments and the open comment sit under their
 * line between blocks of lines, so the code scrolls sideways and the boxes keep the width.
 */
const FileLines: React.FC<{
    file: PrFile
    canComment: boolean
    isPhone: boolean
    threads: Map<string, PrThread[]> | undefined
    pending: PendingComment[]
    draft: Draft | null
    onComment: (line: DiffLine, shift: boolean) => void
    renderThread: (thread: PrThread) => React.ReactNode
    renderPending: (comment: PendingComment) => React.ReactNode
    renderDraft: (draft: Draft) => React.ReactNode
}> = ({
    file,
    canComment,
    isPhone,
    threads,
    pending,
    draft,
    onComment,
    renderThread,
    renderPending,
    renderDraft,
}) => {
    const lines = React.useMemo(() => parseDiffLines(file.patch ?? ''), [file.patch])
    const blocks: React.ReactNode[] = []
    let rows: React.ReactNode[] = []
    const flush = () => {
        if (rows.length === 0) return
        blocks.push(
            <div
                key={`rows-${blocks.length}`}
                className={isPhone ? undefined : 'overflow-x-auto chat-scrollbar'}
            >
                <div className={cn('flex min-w-full flex-col', !isPhone && 'w-max')}>{rows}</div>
            </div>
        )
        rows = []
    }
    lines.forEach((line, index) => {
        const keys = keysOf(line)
        const target = targetOf(line)
        const inRange =
            draft !== null &&
            target !== null &&
            draft.side === target.side &&
            target.line >= (draft.startLine ?? draft.line) &&
            target.line <= draft.line
        rows.push(
            <LineRow
                key={index}
                line={line}
                canComment={canComment}
                isSelected={inRange}
                isPhone={isPhone}
                onComment={(shift) => onComment(line, shift)}
            />
        )
        const lineThreads = keys.flatMap((key) => threads?.get(key) ?? [])
        const linePending = pending.filter(
            (comment) =>
                keys.includes(`${comment.side}:${comment.line}`) && comment.id !== draft?.editingId
        )
        const showDraft =
            draft !== null &&
            target !== null &&
            draft.side === target.side &&
            draft.line === target.line
        if (lineThreads.length === 0 && linePending.length === 0 && !showDraft) return
        flush()
        blocks.push(
            <div key={`after-${index}`}>
                {lineThreads.map(renderThread)}
                {linePending.map(renderPending)}
                {showDraft && renderDraft(draft)}
            </div>
        )
    })
    flush()
    if (lines.length === 0) {
        return (
            <div className="py-2 pl-11 pr-4 font-sans text-[12px] text-[#8E8D8C]">
                {file.previousPath ? `Renamed from ${file.previousPath}` : 'No lines changed.'}
            </div>
        )
    }
    return <div className="py-0.5">{blocks}</div>
}
