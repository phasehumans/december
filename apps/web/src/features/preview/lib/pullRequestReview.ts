import type { DiffLine } from '@/features/preview/utils/diffParser'
import type { PrActor, PrCheck, PrThread } from '@/features/pullrequests/types'

import { parseDiffLines } from '@/features/preview/utils/diffParser'

/**
 * Pure helpers of the pull request review tab: names, check outcomes, the hunk lines of a
 * thread, the pending line comments kept in sessionStorage, and the chat message of
 * "Fix with December".
 */

/** the name shown for a GitHub account: the December app reads as December */
export const actorName = (actor: PrActor | null | undefined): string =>
    actor ? (actor.isDecember ? 'December' : actor.login) : 'Someone'

export type CheckOutcome = 'failed' | 'running' | 'passed' | 'skipped'

export const checkOutcome = (check: PrCheck): CheckOutcome => {
    if (check.status !== 'completed') return 'running'
    switch (check.conclusion) {
        case 'success':
            return 'passed'
        case 'failure':
        case 'timed_out':
        case 'cancelled':
        case 'action_required':
            return 'failed'
        default:
            return 'skipped'
    }
}

/** "3m 05s", "12s", "1h 02m"; null when the run has no start or end */
export const formatDuration = (
    startedAt: string | null,
    completedAt: string | null
): string | null => {
    if (!startedAt || !completedAt) return null
    const ms = new Date(completedAt).getTime() - new Date(startedAt).getTime()
    if (!Number.isFinite(ms) || ms < 0) return null
    const seconds = Math.round(ms / 1000)
    if (seconds < 60) return `${seconds}s`
    const minutes = Math.floor(seconds / 60)
    if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
    return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

/** the hunk header and the last lines of a thread's diff hunk (the commented line is last) */
export const hunkTail = (
    diffHunk: string,
    count = 4
): { header: DiffLine | null; lines: DiffLine[] } => {
    const parsed = parseDiffLines(diffHunk)
    const header = parsed.find((line) => line.type === 'hunk') ?? null
    const lines = parsed.filter((line) => line.type !== 'hunk' && line.type !== 'note')
    return { header, lines: lines.slice(-count) }
}

/** "line 12", "lines 10 to 12", or null for a comment on the whole file */
export const lineLabel = (line: number | null, startLine?: number | null): string | null => {
    if (line === null) return null
    if (startLine && startLine !== line) return `lines ${startLine} to ${line}`
    return `line ${line}`
}

/** a line comment the user wrote and has not sent yet (Add to review) */
export interface PendingComment {
    id: string
    path: string
    line: number
    startLine?: number
    side: 'LEFT' | 'RIGHT'
    body: string
}

/** pending comments live per session and pull request, and survive a reload */
export const pendingCommentsKey = (sessionId: string, number: number) =>
    `december:pr-review-pending:${sessionId}:${number}`

const isPendingComment = (value: unknown): value is PendingComment => {
    const item = value as Partial<PendingComment> | null
    return Boolean(
        item &&
        typeof item.id === 'string' &&
        typeof item.path === 'string' &&
        typeof item.line === 'number' &&
        (item.side === 'LEFT' || item.side === 'RIGHT') &&
        typeof item.body === 'string'
    )
}

export const readPendingComments = (key: string): PendingComment[] => {
    if (typeof sessionStorage === 'undefined') return []
    try {
        const parsed: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]')
        return Array.isArray(parsed) ? parsed.filter(isPendingComment) : []
    } catch (error) {
        console.warn('[pull request] could not read the pending comments', error)
        return []
    }
}

export const writePendingComments = (key: string, comments: PendingComment[]): void => {
    if (typeof sessionStorage === 'undefined') return
    try {
        if (comments.length === 0) sessionStorage.removeItem(key)
        else sessionStorage.setItem(key, JSON.stringify(comments))
    } catch (error) {
        // a full or blocked storage keeps the comments for this page only
        console.warn('[pull request] could not save the pending comments', error)
    }
}

/** what "Fix with December" sends: one thread, failed checks, conflicts, or pending comments */
export type FixRequest =
    | { kind: 'thread'; thread: PrThread }
    | { kind: 'checks'; checks: PrCheck[] }
    | { kind: 'conflicts'; baseRef: string }
    | { kind: 'pending'; comments: PendingComment[]; body?: string }

const ANNOTATIONS_MAX = 10
const OUTPUT_CHARS_MAX = 2000

const sideNote = (side: 'LEFT' | 'RIGHT') => (side === 'LEFT' ? ' of the old file' : '')

const placeOf = (path: string, line: number | null, startLine: number | null | undefined) => {
    const lines = lineLabel(line, startLine)
    return lines ? `${path}, ${lines}` : path
}

const checkOutput = (check: PrCheck): string => {
    const parts: string[] = []
    const summary = check.summary?.trim()
    if (summary) {
        parts.push(
            summary.length > OUTPUT_CHARS_MAX ? `${summary.slice(0, OUTPUT_CHARS_MAX)}...` : summary
        )
    }
    for (const note of check.annotations.slice(0, ANNOTATIONS_MAX)) {
        const at = note.line === null ? note.path : `${note.path}:${note.line}`
        parts.push(`${at} ${note.message.trim()}`)
    }
    return parts.join('\n')
}

/**
 * The chat message of "Fix with December": plain text naming the pull request, the file and
 * lines, the comments or check output, and the branch to push to.
 */
export const buildFixPrompt = (data: {
    number: number
    headRef: string
    request: FixRequest
}): string => {
    const { number, headRef, request } = data
    const sections: string[] = []
    switch (request.kind) {
        case 'thread': {
            const { thread } = request
            const place = placeOf(thread.path, thread.line, thread.startLine)
            sections.push(
                `Pull request #${number} has a review comment on ${place}${sideNote(thread.side)}:`
            )
            sections.push(
                thread.comments
                    .map((comment) => `${actorName(comment.author)}: ${comment.body.trim()}`)
                    .join('\n\n')
            )
            break
        }
        case 'checks': {
            const names = request.checks.map((check) => check.name)
            sections.push(
                names.length === 1
                    ? `Pull request #${number} has a failed check: ${names[0]}.`
                    : `Pull request #${number} has ${names.length} failed checks: ${names.join(', ')}.`
            )
            for (const check of request.checks) {
                const output = checkOutput(check)
                sections.push(output ? `${check.name}:\n${output}` : `${check.name}: no output.`)
            }
            break
        }
        case 'conflicts': {
            sections.push(
                `Pull request #${number} has merge conflicts with ${request.baseRef}. Merge ${request.baseRef} into the branch and settle the conflicts.`
            )
            break
        }
        case 'pending': {
            sections.push(`Review comments on pull request #${number}:`)
            sections.push(
                request.comments
                    .map(
                        (comment, index) =>
                            `${index + 1}. ${placeOf(comment.path, comment.line, comment.startLine)}${sideNote(comment.side)}: ${comment.body.trim()}`
                    )
                    .join('\n')
            )
            const body = request.body?.trim()
            if (body) sections.push(body)
            break
        }
    }
    sections.push(`Fix it and push to the branch ${headRef}.`)
    return sections.join('\n\n')
}
