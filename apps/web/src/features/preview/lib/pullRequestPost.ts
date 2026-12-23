import { create } from 'zustand'

import type { ReviewComment, ReviewPayload } from '@/features/chat/lib/review'
import type { DiffLine } from '@/features/preview/utils/diffParser'
import type { PullRequestTarget } from '@/features/pullrequests/api/pullRequestReview'
import type { PrFile, ReviewLineComment } from '@/features/pullrequests/types'

import { reviewPlace } from '@/features/chat/lib/review'
import { parseDiffLines } from '@/features/preview/utils/diffParser'
import { pullRequestReviewAPI } from '@/features/pullrequests/api/pullRequestReview'
import { ApiError } from '@/shared/api/client'

/**
 * A Changes tab review on the GitHub pull request too (#660). The Changes tab shows the
 * workspace, which may be ahead of the pull request, and GitHub refuses a whole review for one
 * line it does not know. So a comment goes on its line only when the pull request has the same
 * code there; every other comment goes in the review's text with its place.
 */

/** the quoted code of a comment that has no line on the pull request */
const QUOTE_LINES_MAX = 12

/** the rows of a pull request file a comment is about, or null when it has not the same code */
const matchingLines = (rows: DiffLine[], comment: ReviewComment): boolean => {
    const { startLine, endLine = startLine, side = 'new', quote } = comment
    if (!startLine || !endLine) return false
    const lineOf = (row: DiffLine) =>
        side === 'old'
            ? row.type === 'deleted'
                ? row.oldLine
                : undefined
            : row.type === 'added' || row.type === 'context'
              ? row.newLine
              : undefined
    const first = rows.findIndex((row) => lineOf(row) === startLine)
    const last = rows.findIndex((row) => lineOf(row) === endLine)
    if (first === -1 || last < first) return false
    const range = rows.slice(first, last + 1)
    // GitHub takes a range only inside one hunk
    if (range.some((row) => row.type === 'hunk')) return false

    const code = range.filter((row) => lineOf(row) !== undefined).map((row) => row.content)
    // a comment on empty lines has no quote
    if (!quote) return code.every((line) => !line.trim())
    // the quote may hold more: deleted lines picked together with the new ones. a quote cut at
    // its limit can miss lines, and its comment then goes in the text
    const quoted = quote.split('\n')
    let at = 0
    return code.every((line) => {
        const found = quoted.indexOf(line, at)
        if (found === -1) return false
        at = found + 1
        return true
    })
}

const asText = (comment: ReviewComment): string => {
    const lines = [`\`${reviewPlace(comment)}\`${comment.side === 'old' ? ' (deleted lines)' : ''}`]
    if (comment.quote) {
        const quoted = comment.quote.split('\n')
        const shown = quoted.slice(0, QUOTE_LINES_MAX)
        if (quoted.length > QUOTE_LINES_MAX) shown.push('…')
        // a fence longer than any in the code, so the code cannot close it
        const longest = Math.max(2, ...(comment.quote.match(/`+/g) ?? []).map((run) => run.length))
        const fence = '`'.repeat(longest + 1)
        lines.push('', fence, ...shown, fence)
    }
    lines.push('', comment.text.trim())
    return lines.join('\n')
}

const withPlace = (comment: ReviewComment): ReviewLineComment => {
    const { path, startLine = 1, endLine = startLine, side, text } = comment
    return {
        path,
        line: endLine,
        ...(startLine < endLine ? { startLine } : {}),
        side: side === 'old' ? 'LEFT' : 'RIGHT',
        body: text.trim(),
    }
}

/** the review in GitHub's words: comments on lines, and the note and the rest as its text */
export const toPullRequestReview = (
    review: ReviewPayload,
    files: Pick<PrFile, 'path' | 'patch'>[]
): { body?: string; comments: ReviewLineComment[] } => {
    const rowsOf = new Map<string, DiffLine[]>()
    const comments: ReviewLineComment[] = []
    const texts: string[] = review.note?.trim() ? [review.note.trim()] : []
    for (const comment of review.comments) {
        let rows = rowsOf.get(comment.path)
        if (!rows) {
            rows = parseDiffLines(files.find((file) => file.path === comment.path)?.patch ?? '')
            rowsOf.set(comment.path, rows)
        }
        if (matchingLines(rows, comment)) comments.push(withPlace(comment))
        else texts.push(asText(comment))
    }
    return { ...(texts.length > 0 ? { body: texts.join('\n\n') } : {}), comments }
}

/** posts a review on the pull request, as comments only: it never approves or blocks */
export const postReviewOnPullRequest = async (data: {
    target: PullRequestTarget
    review: ReviewPayload
}): Promise<void> => {
    const { target, review } = data
    const { files, headSha } = (await pullRequestReviewAPI.getFiles(target)) ?? {}
    if (!files || !headSha) throw new Error('the pull request files did not come')
    const send = (from: Pick<PrFile, 'path' | 'patch'>[]) =>
        pullRequestReviewAPI.review(target, {
            event: 'COMMENT',
            commitId: headSha,
            ...toPullRequestReview(review, from),
        })
    try {
        await send(files)
    } catch (error) {
        // GitHub refused a line (a push in between): the same review, all in its text
        if (!(error instanceof ApiError) || error.status !== 422) throw error
        await send([])
    }
}

interface PullRequestPostState {
    /** session id -> the review GitHub did not take, for Try again. kept outside the tab: a
     * phone goes back to the chat after a send */
    failed: Record<string, { target: PullRequestTarget; review: ReviewPayload } | undefined>
    /** posts in the background; true when GitHub took it. never throws */
    post: (
        sessionId: string,
        data: { target: PullRequestTarget; review: ReviewPayload }
    ) => Promise<boolean>
}

export const usePullRequestPost = create<PullRequestPostState>((set) => {
    const setFailed = (sessionId: string, value: PullRequestPostState['failed'][string]) =>
        set((state) => ({ failed: { ...state.failed, [sessionId]: value } }))
    return {
        failed: {},
        post: async (sessionId, data) => {
            setFailed(sessionId, undefined)
            try {
                await postReviewOnPullRequest(data)
                return true
            } catch (error) {
                console.warn('[changes] could not post the review on the pull request', error)
                setFailed(sessionId, data)
                return false
            }
        },
    }
})
