import { cloudRow, decemberAppUrl, liveRow } from '../agents/agents-source'
import { CloudSessions } from '../agents/cloud-sessions'
import { readLiveStatuses, readPlace, requestLiveSession } from '../agents/local-sessions'
import { loadConfig } from '../config'
import { FileSessionRepository } from '../file-session-repository'
import { getDecemberServerUrl } from '../utils/december-credits'
import { convertAgentMessagesToDifferentialMessages } from '../utils/message-converter'

import type { LiveStatus } from '../agents/types'
import type { AgentRow, MessageItem } from '@december/tui'

/**
 * O8-A: `december agents ls | send | read`. The same sessions as /agents, for scripts and
 * other agents: the other terminals over their sockets, closed sessions from their files,
 * and cloud sessions with the December sign-in.
 */
interface Found {
    row: AgentRow
    status?: LiveStatus
}

const RECENT_LOCAL = 12
const READ_MESSAGES = 40

async function collect(): Promise<{
    found: Found[]
    cloud: CloudSessions | null
    notice?: string
}> {
    const all = readLiveStatuses()
    const live = all.filter((s) => s.hasMessages)
    const found: Found[] = live.map((status) => ({ row: liveRow(status, undefined), status }))
    // an open session with no prompt yet is neither live work nor closed
    const liveIds = new Set(all.map((s) => s.sessionId))

    try {
        const sessions = await new FileSessionRepository().listSessions()
        for (const s of sessions
            .filter((s) => s.messageCount > 0 && Boolean(s.title || s.preview))
            .filter((s) => !liveIds.has(s.id))
            .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt))
            .slice(0, RECENT_LOCAL)) {
            const place = readPlace(s.id)
            found.push({
                row: {
                    id: `local:${s.id}`,
                    sessionId: s.id,
                    place: 'local',
                    title: s.title || s.preview || 'Untitled session',
                    repo: place.repo,
                    branch: place.branch,
                    state: 'idle',
                    live: false,
                    updatedAt: +new Date(s.updatedAt),
                },
            })
        }
    } catch {
        // Intentionally swallowed: the list shows the open sessions only
    }

    const config = await loadConfig()
    if (!config.decemberToken) return { found, cloud: null }
    const serverUrl = getDecemberServerUrl()
    const cloud = new CloudSessions({
        serverUrl,
        appUrl: decemberAppUrl(serverUrl),
        token: config.decemberToken,
        onChange: () => {},
    })
    for (const state of await cloud.fetchOnce()) found.push({ row: cloudRow(state, undefined) })
    return { found, cloud, notice: cloud.error }
}

function stateWord(row: AgentRow): string {
    if (row.place === 'local' && !row.live) return 'closed'
    return row.state
}

/** local ids are `session-<time>`: the part that tells them apart */
export function shortSessionId(id: string): string {
    return id.startsWith('session-') ? id.slice('session-'.length) : id.slice(0, 8)
}

/** an id, the start of an id or short id (4+ characters), or words of the title */
export function findSession(found: Found[], target: string): Found | string {
    const t = target.trim().toLowerCase()
    if (!t) return 'Name a session: its ID or words of its title.'
    const ids = (f: Found) => [
        f.row.sessionId.toLowerCase(),
        shortSessionId(f.row.sessionId).toLowerCase(),
    ]
    const exact = found.filter((f) => ids(f).includes(t))
    if (exact.length === 1) return exact[0]!
    const prefix = t.length >= 4 ? found.filter((f) => ids(f).some((id) => id.startsWith(t))) : []
    if (prefix.length === 1) return prefix[0]!
    const byTitle = found.filter((f) => f.row.title.toLowerCase().includes(t))
    if (byTitle.length === 1) return byTitle[0]!
    const matches = prefix.length ? prefix : byTitle
    if (matches.length === 0) return `No session matches "${target}". Run december agents ls.`
    const names = matches
        .slice(0, 5)
        .map((f) => `  ${shortSessionId(f.row.sessionId)}  ${f.row.title}`)
        .join('\n')
    return `"${target}" matches ${matches.length} sessions. Use its ID:\n${names}`
}

function toJson(row: AgentRow) {
    return {
        id: row.sessionId,
        place: row.place,
        state: stateWord(row),
        title: row.title,
        repo: row.repo ?? null,
        branch: row.branch ?? null,
        activity: row.activity ?? null,
        waiting: row.waiting
            ? { kind: row.waiting.kind, title: row.waiting.title, options: row.waiting.options }
            : null,
        pr: row.pr ?? null,
        prState: row.prState ?? null,
        updatedAt: new Date(row.updatedAt).toISOString(),
    }
}

function pad(text: string, width: number): string {
    const cut = text.length > width ? `${text.slice(0, width - 1)}…` : text
    return cut.padEnd(width)
}

function lastAnswer(messages: MessageItem[]): string | undefined {
    for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i]!
        if (m.role === 'assistant' && m.content?.trim()) return m.content.trim()
    }
    return undefined
}

async function readMessages(f: Found, cloud: CloudSessions | null): Promise<MessageItem[]> {
    if (f.row.place === 'cloud') {
        if (!cloud) throw new Error('Sign in with December to read cloud sessions (/login).')
        return cloud.fetchMessages(f.row.sessionId, READ_MESSAGES)
    }
    if (f.status) {
        const res = await requestLiveSession(f.status.socket, { op: 'chat', limit: READ_MESSAGES })
        if (!res.ok) throw new Error((res as { error?: string }).error)
        return res.messages ?? []
    }
    const context = await new FileSessionRepository().loadContext(f.row.sessionId)
    return convertAgentMessagesToDifferentialMessages(context as any[])
}

export async function handleAgentsCommand(options: {
    action: string
    args: string[]
    json: boolean
}): Promise<number> {
    const { action, args, json } = options
    const out = (text: string) => process.stdout.write(`${text}\n`)
    const fail = (text: string) => {
        process.stderr.write(`${text}\n`)
        return 1
    }
    if (!['ls', 'list', 'send', 'read'].includes(action)) {
        return fail(
            'Usage: december agents [ls | send <session> <message> | read <session>] [--json]'
        )
    }

    const { found, cloud, notice } = await collect()

    if (action === 'ls' || action === 'list') {
        if (json) {
            out(
                JSON.stringify(
                    found.map((f) => toJson(f.row)),
                    null,
                    2
                )
            )
            return 0
        }
        if (notice) process.stderr.write(`${notice}\n`)
        if (found.length === 0) {
            out('No sessions yet.')
            return 0
        }
        out(`${pad('STATE', 9)} ${pad('WHERE', 6)} ${pad('ID', 13)}  ${pad('SESSION', 40)} REPO`)
        for (const { row } of found) {
            const place = [row.repo, row.branch].filter(Boolean).join(' · ')
            out(
                `${pad(stateWord(row), 9)} ${pad(row.place, 6)} ${pad(shortSessionId(row.sessionId), 13)}  ${pad(row.title, 40)} ${place}`
            )
        }
        return 0
    }

    const target = args[0] ?? ''
    const match = findSession(found, target)
    if (typeof match === 'string') return fail(match)
    const { row, status } = match

    if (action === 'send') {
        const text = args.slice(1).join(' ').trim()
        if (!text) return fail('Usage: december agents send <session> <message>')
        if (row.place === 'cloud') {
            const error = await cloud!.sendOnce(row.sessionId, text)
            if (error) return fail(error)
        } else if (status) {
            const res = await requestLiveSession(status.socket, { op: 'reply', text })
            if (!res.ok) return fail((res as { error?: string }).error || 'That did not work.')
        } else {
            return fail(`That session is closed. Open it with: december resume ${row.sessionId}`)
        }
        if (json) out(JSON.stringify({ ok: true, id: row.sessionId }))
        else out(`Sent to ${row.title}.`)
        return 0
    }

    // read: the last answer of the session
    let messages: MessageItem[]
    try {
        messages = await readMessages(match, cloud)
    } catch (err: any) {
        return fail(err?.message || 'The session could not be read.')
    }
    const answer = lastAnswer(messages)
    if (json) {
        out(JSON.stringify({ ...toJson(row), answer: answer ?? null }, null, 2))
        return 0
    }
    if (!answer) {
        const last = messages.findLast((m) => m.role === 'error' || m.role === 'user')
        return fail(
            last?.role === 'error'
                ? `The last turn ended on an error: ${last.content ?? 'no details'}`
                : 'The session has no answer yet.'
        )
    }
    out(answer)
    return 0
}
