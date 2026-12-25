import fs from 'node:fs'

import { loadConfig } from '../config'
import { getDecemberServerUrl } from '../utils/december-credits'
import { convertAgentMessagesToDifferentialMessages } from '../utils/message-converter'
import { getModelLabel } from '../utils/models'

import {
    cloudWorkedMs,
    CloudSessions,
    isWorkingVmStatus,
    type CloudSessionState,
} from './cloud-sessions'
import { readLiveStatuses, readPlace, readSavedChanges, requestLiveSession } from './local-sessions'
import { agentsSeenFile } from './paths'
import { trimForTransfer } from './session-facts'

import type { AgentsResponse, LiveSessionHost, LiveStatus } from './types'
import type { FileSessionRepository } from '../file-session-repository'
import type {
    AgentAnswer,
    AgentPrChecks,
    AgentPrState,
    AgentRow,
    AgentsSource,
    MessageItem,
} from '@december/tui'

const LOCAL_POLL_MS = 1_000
const RECENT_POLL_MS = 20_000
/** The list scrolls, so this is only a guard against a very long history (A1-A) */
const RECENT_LOCAL = 200
const CHAT_MESSAGES = 80
/** the Changes tab of another terminal: a snapshot diff can take a moment */
const CHANGES_TIMEOUT_MS = 10_000
/** O9: a local session leaves Recent under this key in the seen file */
const archivedKey = (id: string) => `archived:${id}`

/** the web app's page for a cloud session, next to the server the CLI talks to */
export function decemberAppUrl(serverUrl = getDecemberServerUrl()): string {
    if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '')
    return /localhost|127\.0\.0\.1/.test(serverUrl)
        ? 'http://localhost:5173'
        : 'https://app.trydecember.com'
}

type SeenMap = Record<string, number>

function failure(res: AgentsResponse): string {
    return (res as { error?: string }).error || 'That did not work.'
}

function readSeen(): SeenMap {
    try {
        const parsed = JSON.parse(fs.readFileSync(agentsSeenFile(), 'utf8'))
        return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
        // Intentionally swallowed: nothing seen yet
        return {}
    }
}

function writeSeen(update: SeenMap): void {
    // other terminals write it too: merge with what is there now
    const merged = { ...readSeen(), ...update }
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000
    for (const [key, at] of Object.entries(merged)) if (at < cutoff) delete merged[key]
    try {
        const file = agentsSeenFile()
        fs.writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify(merged))
        fs.renameSync(`${file}.${process.pid}.tmp`, file)
    } catch {
        // Intentionally swallowed: the row stays under Done until the next try
    }
}

/** a live local session as a row; `seenAt` moves a finished one from Done to Recent */
export function liveRow(status: LiveStatus, seenAt: number | undefined): AgentRow {
    const here = status.pid === process.pid
    let state = status.state
    if ((state === 'done' || state === 'failed') && (here || (seenAt ?? 0) >= status.since)) {
        state = 'idle'
    }
    return {
        id: `local:${status.sessionId}`,
        sessionId: status.sessionId,
        place: 'local',
        title: status.title || 'Untitled session',
        repo: status.repo,
        branch: status.branch,
        state,
        live: true,
        here,
        activity: status.activity,
        waiting: status.waiting,
        added: status.added,
        removed: status.removed,
        pr: status.pr,
        prUrl: status.prUrl,
        model: status.model,
        workedMs: status.workedMs,
        tokens: status.tokens,
        costCents: status.costCents,
        updatedAt: status.since,
    }
}

function toPrState(value: unknown): AgentPrState | undefined {
    return value === 'open' || value === 'draft' || value === 'merged' || value === 'closed'
        ? value
        : undefined
}

function toPrChecks(value: unknown): AgentPrChecks | undefined {
    return value === 'pending' || value === 'passing' || value === 'failing' ? value : undefined
}

export function cloudRow(
    state: CloudSessionState,
    seenAt: number | undefined,
    now: number = Date.now()
): AgentRow {
    const { item } = state
    const updatedAt = Date.parse(item.updatedAt) || Date.now()
    let rowState: AgentRow['state']
    if (item.needsAnswer) rowState = 'waiting'
    else if (isWorkingVmStatus(item.vmStatus)) rowState = 'working'
    else if ((seenAt ?? 0) >= updatedAt) rowState = 'idle'
    else rowState = item.vmStatus === 'FAILED' ? 'failed' : 'done'
    return {
        id: `cloud:${item.id}`,
        sessionId: item.id,
        place: 'cloud',
        title: item.title || 'New Chat',
        repo: item.githubRepoName ?? undefined,
        branch: item.branch ?? undefined,
        state: rowState,
        live: isWorkingVmStatus(item.vmStatus),
        activity: state.activity,
        costCents: item.costInCents ?? undefined,
        workedMs: cloudWorkedMs(item, now) || undefined,
        waiting:
            rowState === 'waiting'
                ? (state.waiting ?? {
                      key: '',
                      kind: 'question',
                      title: 'Waiting for your answer',
                      options: [],
                  })
                : undefined,
        pr: item.prNumber ?? undefined,
        prState: toPrState(item.prState),
        prChecks: toPrChecks(item.prChecks),
        prUrl: item.prUrl ?? undefined,
        prTitle: item.prTitle ?? undefined,
        added: item.prAdditions ?? undefined,
        removed: item.prDeletions ?? undefined,
        model:
            typeof item.config?.model === 'string' ? getModelLabel(item.config.model) : undefined,
        updatedAt,
    }
}

export interface AgentsSourceOptions {
    /** the session open in this terminal */
    host: LiveSessionHost
    sessionRepository: FileSessionRepository
    /** resumes a closed local session in this terminal */
    resume: (sessionId: string) => Promise<string | void>
    openUrl: (url: string) => Promise<void>
}

/** /agents: this terminal, the other December terminals, closed sessions and the cloud */
export function createAgentsSource(options: AgentsSourceOptions): AgentsSource {
    let onRows: ((rows: AgentRow[], notice?: string) => void) | null = null
    let live: LiveStatus[] = []
    let recent: AgentRow[] = []
    let seen: SeenMap = {}
    let cloud: CloudSessions | null = null
    let localTimer: ReturnType<typeof setInterval> | null = null
    let recentTimer: ReturnType<typeof setInterval> | null = null
    let lastJson = ''

    const emit = (force = false) => {
        if (!onRows) return
        const liveIds = new Set(live.map((s) => s.sessionId))
        const rows: AgentRow[] = [
            ...live
                .filter((s) => s.hasMessages)
                .map((s) => liveRow(s, seen[`local:${s.sessionId}`])),
            ...recent.filter(
                (r) => !liveIds.has(r.sessionId) && !((seen[archivedKey(r.id)] ?? 0) >= r.updatedAt)
            ),
            ...(cloud?.list() ?? []).map((s) => cloudRow(s, seen[`cloud:${s.item.id}`])),
        ]
        const notice = cloud?.error
        const json = JSON.stringify([rows, notice])
        if (!force && json === lastJson) return
        lastJson = json
        onRows(rows, notice)
    }

    const pollLocal = () => {
        live = readLiveStatuses()
        emit()
    }

    const loadRecent = async () => {
        try {
            const sessions = await options.sessionRepository.listSessions()
            recent = sessions
                // a session with no prompt in it (only its system message) is not work
                .filter((s) => s.messageCount > 0 && Boolean(s.title || s.preview))
                .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt))
                .slice(0, RECENT_LOCAL + live.length)
                .map((s) => {
                    const place = readPlace(s.id)
                    return {
                        id: `local:${s.id}`,
                        sessionId: s.id,
                        place: 'local' as const,
                        title: s.title || s.preview || 'Untitled session',
                        repo: place.repo,
                        branch: place.branch,
                        state: 'idle' as const,
                        live: false,
                        updatedAt: +new Date(s.updatedAt),
                    }
                })
            emit()
        } catch {
            // Intentionally swallowed: Recent shows live sessions only
        }
    }

    const findLive = (row: AgentRow) => live.find((s) => s.sessionId === row.sessionId)

    return {
        open(callback) {
            onRows = callback
            seen = readSeen()
            lastJson = ''
            pollLocal()
            void loadRecent()
            localTimer = setInterval(pollLocal, LOCAL_POLL_MS)
            localTimer.unref?.()
            recentTimer = setInterval(() => void loadRecent(), RECENT_POLL_MS)
            recentTimer.unref?.()
            // C6: cloud rows only for a December sign-in; the list never waits on them
            void loadConfig().then((config) => {
                if (!onRows || !config.decemberToken) return
                const serverUrl = getDecemberServerUrl()
                cloud = new CloudSessions({
                    serverUrl,
                    appUrl: decemberAppUrl(serverUrl),
                    token: config.decemberToken,
                    onChange: () => emit(),
                })
                cloud.start()
            })
            emit(true)
        },

        close() {
            onRows = null
            if (localTimer) clearInterval(localTimer)
            if (recentTimer) clearInterval(recentTimer)
            localTimer = recentTimer = null
            cloud?.stop()
            cloud = null
        },

        watchChat(row, onChat) {
            if (row.place === 'cloud') {
                if (!cloud) {
                    onChat(null, 'Not connected to December cloud.')
                    return () => {}
                }
                return cloud.watchChat(row.sessionId, onChat)
            }
            if (row.here) {
                // the same message objects as the chat: the line cache keeps its layout
                const push = () => onChat(options.host.messages().slice(-CHAT_MESSAGES))
                push()
                const timer = setInterval(push, LOCAL_POLL_MS)
                timer.unref?.()
                return () => clearInterval(timer)
            }
            const status = findLive(row)
            if (!status) {
                // a closed session: its saved chat, once
                let cancelled = false
                void options.sessionRepository
                    .loadContext(row.sessionId)
                    .then((messages) => {
                        if (cancelled) return
                        const items = convertAgentMessagesToDifferentialMessages(messages as any[])
                        onChat(trimForTransfer(items, CHAT_MESSAGES))
                    })
                    .catch((err: any) => {
                        if (!cancelled) onChat(null, err?.message || 'The chat could not load.')
                    })
                return () => {
                    cancelled = true
                }
            }
            let last = ''
            let inFlight = false
            const pull = async () => {
                if (inFlight) return
                inFlight = true
                const res = await requestLiveSession(status.socket, {
                    op: 'chat',
                    limit: CHAT_MESSAGES,
                })
                inFlight = false
                if (!res.ok) {
                    onChat(null, failure(res))
                    return
                }
                const json = JSON.stringify(res.messages ?? [])
                if (json === last) return
                last = json
                onChat((res.messages ?? []) as MessageItem[])
            }
            void pull()
            const timer = setInterval(() => void pull(), LOCAL_POLL_MS)
            timer.unref?.()
            return () => clearInterval(timer)
        },

        async answer(row, waitingKey, answer: AgentAnswer) {
            if (row.place === 'cloud') {
                if (!cloud) return 'Not connected to December cloud.'
                const text = 'text' in answer ? answer.text : row.waiting?.options[answer.index]
                if (text === undefined) return 'There is no such option.'
                return cloud.answer(row.sessionId, waitingKey, text)
            }
            if (row.here) return options.host.answer(waitingKey, answer)
            const status = findLive(row)
            if (!status) return 'That session is closed.'
            const res = await requestLiveSession(status.socket, {
                op: 'answer',
                key: waitingKey,
                answer,
            })
            if (!res.ok) return failure(res)
            pollLocal()
        },

        async interrupt(row) {
            if (row.place === 'cloud') return cloud ? cloud.interrupt(row.sessionId) : undefined
            if (row.here) return options.host.interrupt()
            const status = findLive(row)
            if (!status) return 'That session is closed.'
            const res = await requestLiveSession(status.socket, { op: 'interrupt' })
            if (!res.ok) return failure(res)
            pollLocal()
        },

        async reply(row, text) {
            if (row.place === 'cloud') {
                return cloud ? cloud.reply(row.sessionId, text) : 'Not connected to December cloud.'
            }
            if (row.here) return options.host.reply(text)
            const status = findLive(row)
            if (!status) return 'That session is closed.'
            const res = await requestLiveSession(status.socket, { op: 'reply', text })
            if (!res.ok) return failure(res)
        },

        resume(row) {
            return options.resume(row.sessionId)
        },

        async loadChanges(row) {
            if (row.place === 'cloud') {
                return cloud ? cloud.loadChanges(row.sessionId) : 'Not connected to December cloud.'
            }
            if (row.here) return (await options.host.changes()) ?? []
            const status = findLive(row)
            if (!status) {
                return readSavedChanges(row.sessionId) ?? 'No changes were saved for this session.'
            }
            const res = await requestLiveSession(
                status.socket,
                { op: 'changes' },
                CHANGES_TIMEOUT_MS
            )
            if (!res.ok) return failure(res)
            return res.changes ?? []
        },

        async archive(row) {
            if (row.place === 'cloud') {
                return cloud ? cloud.archive(row.sessionId) : 'Not connected to December cloud.'
            }
            if (row.live) return 'This session is open in a terminal.'
            // the session file stays, so /resume still finds it
            const at = Date.now()
            seen[archivedKey(row.id)] = at
            writeSeen({ [archivedKey(row.id)]: at })
            emit()
        },

        openPullRequest(row) {
            if (!row.prUrl) return 'This session has no pull request.'
            options.openUrl(row.prUrl).catch(() => {
                // Intentionally swallowed: the link is in the PR tab to open by hand
            })
        },

        openWeb(row) {
            if (!cloud) return 'Not connected to December cloud.'
            const url = cloud.webUrl(row.sessionId)
            options.openUrl(url).catch(() => {
                // Intentionally swallowed: the toast below names the page to open by hand
            })
        },

        markSeen(row) {
            const at = Date.now()
            seen[row.id] = at
            writeSeen({ [row.id]: at })
            emit()
        },
    }
}

/** V8-A: counts the other terminals' sessions waiting on the user, every few seconds */
export function startWaitingCount(onCount: (count: number) => void): () => void {
    const tick = () => {
        const count = readLiveStatuses().filter(
            (s) => s.pid !== process.pid && s.state === 'waiting' && s.hasMessages
        ).length
        onCount(count)
    }
    tick()
    const timer = setInterval(tick, 3_000)
    timer.unref?.()
    return () => clearInterval(timer)
}
