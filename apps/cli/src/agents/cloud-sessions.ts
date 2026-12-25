import { describeActivity } from '@december/tui'
import { io, type Socket } from 'socket.io-client'

import pkg from '../../package.json' with { type: 'json' }

import { cloudEventStep, convertCloudMessages, type CloudMessageRow } from './cloud-messages'
import { parseUnifiedDiff } from './session-facts'

import type { AgentFileChange, AgentWaiting, MessageItem } from '@december/tui'

// keeps "cli" in it, so the server labels the sign-in as the CLI
export const CLI_USER_AGENT = `december-cli/${pkg.version} (${process.platform}; ${process.arch})`
const REQUEST_TIMEOUT_MS = 6_000
/** C7-b: finished cloud sessions stay this long */
const RECENT_MS = 24 * 60 * 60 * 1000
/** rooms joined for live activity (U1-A); more working sessions show "Working" only */
const MAX_LIVE_ROOMS = 10

/** one row of `GET /sessions` */
export interface CloudSessionItem {
    id: string
    title: string
    updatedAt: string
    needsAnswer: boolean
    vmStatus: 'PROVISIONING' | 'RUNNING' | 'STOPPED' | 'FAILED' | null
    isArchived?: boolean
    branch?: string | null
    prNumber?: number | null
    prState?: string | null
    /** the checks on its newest commit: pending, passing or failing; an older server sends none */
    prChecks?: string | null
    prUrl?: string | null
    prTitle?: string | null
    prAdditions?: number | null
    prDeletions?: number | null
    githubRepoName?: string | null
    githubRepoOwner?: string | null
    /** december credits used; an older server does not send it */
    costInCents?: number | null
    /** ms the agent worked in the runs that ended; an older server does not send it */
    workedMs?: number | null
    /** the start of the run that goes on now, to count up from; null when no run works */
    runStartedAt?: string | null
    /** the session's run settings: model, provider, effort */
    config?: { model?: unknown } | null
}

export interface CloudSessionState {
    item: CloudSessionItem
    waiting?: AgentWaiting
    activity?: string
}

export function isWorkingVmStatus(status: CloudSessionItem['vmStatus']): boolean {
    return status === 'PROVISIONING' || status === 'RUNNING'
}

/**
 * The time the agent worked: the runs that ended, plus the run that goes on up to now. The
 * part that goes on counts in whole minutes, as the header shows it, so a row changes once
 * a minute and not on each read. Undefined when the server sent no time.
 */
export function cloudWorkedMs(item: CloudSessionItem, now: number): number | undefined {
    if (typeof item.workedMs !== 'number') return undefined
    const startedAt = item.runStartedAt ? Date.parse(item.runStartedAt) : NaN
    // the event of a run that ended comes before the list with its sum: stop counting then
    if (!isWorkingVmStatus(item.vmStatus) || !Number.isFinite(startedAt)) return item.workedMs
    const total = item.workedMs + Math.max(0, now - startedAt)
    return Math.floor(total / 60_000) * 60_000
}

/** the server's `session_status` event: the run state of one session, and its checks */
export interface CloudStatusEvent {
    sessionId: string
    vmStatus: string
    needsAnswer: boolean
    /** an older server does not send it */
    prChecks?: string | null
}

/**
 * Puts a `session_status` event on the row of its session. A change of the run state is
 * news, so the row counts as changed now. A change of the checks alone is not: the row
 * keeps its date, and does not come back as done.
 */
export function applyCloudStatus(item: CloudSessionItem, event: CloudStatusEvent, now: number) {
    const checksOnly =
        event.prChecks !== undefined &&
        event.prChecks !== (item.prChecks ?? null) &&
        event.vmStatus === item.vmStatus &&
        event.needsAnswer === item.needsAnswer
    if (event.prChecks !== undefined) item.prChecks = event.prChecks
    item.vmStatus = event.vmStatus as CloudSessionItem['vmStatus']
    item.needsAnswer = event.needsAnswer
    if (!checksOnly) item.updatedAt = new Date(now).toISOString()
}

/** C7-b: running, waiting, or changed in the last 24 hours; never archived */
export function keepCloudSession(item: CloudSessionItem, now: number): boolean {
    if (item.isArchived) return false
    if (item.needsAnswer || isWorkingVmStatus(item.vmStatus)) return true
    const at = Date.parse(item.updatedAt)
    return Number.isFinite(at) && now - at < RECENT_MS
}

/** `GET /sessions/:id/pending-question` to the prompt the row shows */
export function toCloudWaiting(pending: any): AgentWaiting | undefined {
    const q = pending?.questions?.[0]
    if (!q || typeof q.question !== 'string') return undefined
    const isPlan = /^approve this plan/i.test(q.question.trim())
    return {
        key: String(pending.questionId ?? ''),
        kind: isPlan ? 'plan' : 'question',
        title: q.question,
        options: Array.isArray(q.options) ? q.options.map(String) : [],
        allowText: true,
    }
}

export interface CloudSessionsOptions {
    serverUrl: string
    appUrl: string
    token: string
    onChange: () => void
    now?: () => number
}

/** C1-C3: the user's cloud sessions, live over the server's socket while /agents is open */
export class CloudSessions {
    private readonly sessions = new Map<string, CloudSessionState>()
    private socket: Socket | null = null
    private readonly joined = new Set<string>()
    private watched: { id: string; onChat: (m: MessageItem[] | null, e?: string) => void } | null =
        null
    private chatTimer: ReturnType<typeof setTimeout> | null = null
    private chatPoll: ReturnType<typeof setInterval> | null = null
    private listTimer: ReturnType<typeof setTimeout> | null = null
    private pollTimer: ReturnType<typeof setInterval> | null = null
    private stopped = true
    /** a sentence for the list when the cloud part failed */
    error?: string
    loaded = false

    constructor(private readonly options: CloudSessionsOptions) {}

    private now(): number {
        return (this.options.now ?? Date.now)()
    }

    list(): CloudSessionState[] {
        return [...this.sessions.values()]
    }

    start(): void {
        this.stopped = false
        void this.fetchList()
        this.connect()
        // the socket keeps the list live; this catches anything it missed
        this.pollTimer = setInterval(() => void this.fetchList(), 30_000)
        this.pollTimer.unref?.()
    }

    stop(): void {
        this.stopped = true
        for (const timer of [this.chatTimer, this.listTimer]) if (timer) clearTimeout(timer)
        if (this.pollTimer) clearInterval(this.pollTimer)
        if (this.chatPoll) clearInterval(this.chatPoll)
        this.chatTimer = this.listTimer = null
        this.pollTimer = this.chatPoll = null
        this.watched = null
        this.joined.clear()
        this.socket?.disconnect()
        this.socket = null
    }

    private async api(pathname: string, init?: RequestInit): Promise<any> {
        const res = await fetch(`${this.options.serverUrl}/api/v1${pathname}`, {
            ...init,
            headers: {
                Authorization: `Bearer ${this.options.token}`,
                'User-Agent': CLI_USER_AGENT,
                ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
                ...(init?.headers ?? {}),
            },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        if (res.status === 401) throw new Error('Sign in again to see cloud sessions (/login).')
        const body: any = await res.json().catch(() => null)
        if (!res.ok || body?.success === false) {
            throw new Error(body?.message || `December cloud answered ${res.status}.`)
        }
        return body?.data
    }

    private async fetchList(): Promise<void> {
        try {
            const data = await this.api(
                '/sessions?isArchived=false&sortBy=updatedAt&sortOrder=desc&limit=40'
            )
            if (this.stopped) return
            const items: CloudSessionItem[] = Array.isArray(data?.sessions) ? data.sessions : []
            const now = this.now()
            const keep = new Set<string>()
            for (const item of items) {
                if (!keepCloudSession(item, now)) continue
                keep.add(item.id)
                const prev = this.sessions.get(item.id)
                this.sessions.set(item.id, {
                    item,
                    waiting: item.needsAnswer ? prev?.waiting : undefined,
                    activity: isWorkingVmStatus(item.vmStatus) ? prev?.activity : undefined,
                })
                if (item.needsAnswer) void this.fetchPending(item.id)
            }
            for (const id of [...this.sessions.keys()]) if (!keep.has(id)) this.sessions.delete(id)
            this.error = undefined
            this.loaded = true
            this.joinLiveRooms()
        } catch (err: any) {
            this.error = err?.message || 'Cloud sessions could not load.'
            this.loaded = true
        }
        this.options.onChange()
    }

    private scheduleList(): void {
        if (this.listTimer || this.stopped) return
        this.listTimer = setTimeout(() => {
            this.listTimer = null
            void this.fetchList()
        }, 800)
        this.listTimer.unref?.()
    }

    private async fetchPending(id: string): Promise<void> {
        try {
            const pending = await this.api(`/sessions/${encodeURIComponent(id)}/pending-question`)
            const state = this.sessions.get(id)
            if (!state || this.stopped) return
            state.waiting = toCloudWaiting(pending)
            this.options.onChange()
        } catch {
            // Intentionally swallowed: the row still says "question"; the next status tries again
        }
    }

    private connect(): void {
        const socket = io(this.options.serverUrl, {
            path: '/socket.io/',
            auth: { token: this.options.token },
            transports: ['websocket'],
            reconnection: true,
            extraHeaders: { 'User-Agent': CLI_USER_AGENT },
        })
        this.socket = socket
        socket.on('connect', () => {
            this.joined.clear()
            this.joinLiveRooms()
            if (this.watched) this.join(this.watched.id)
        })
        socket.on('session_status', (event: CloudStatusEvent) => {
            const state = this.sessions.get(event.sessionId)
            if (state) {
                applyCloudStatus(state.item, event, this.now())
                if (!event.needsAnswer) state.waiting = undefined
                if (!isWorkingVmStatus(state.item.vmStatus)) state.activity = undefined
                if (event.needsAnswer) void this.fetchPending(event.sessionId)
                this.options.onChange()
            }
            // a new session, a title, a pull request: the list has them
            this.scheduleList()
        })
        socket.on('agent_event', (event: any) => {
            const id = event?.sessionId
            const state = id ? this.sessions.get(id) : undefined
            if (state) {
                const step = cloudEventStep(event)
                if (step) {
                    const activity = describeActivity([step], true)
                    if (activity && activity !== state.activity) {
                        state.activity = activity
                        this.options.onChange()
                    }
                }
                if (event.type === 'AgentEnd' || event.type === 'RunClosed') {
                    state.activity = undefined
                    this.scheduleList()
                }
            }
            if (this.watched && id === this.watched.id && event.type !== 'StreamChunk') {
                this.scheduleChat()
            }
        })
        socket.on('connect_error', () => {
            this.error = 'December cloud is not reachable right now.'
            this.options.onChange()
        })
    }

    private join(id: string): void {
        if (!this.socket?.connected || this.joined.has(id)) return
        this.joined.add(id)
        this.socket.emit('join_session', id)
    }

    private joinLiveRooms(): void {
        const working = this.list()
            .filter((s) => isWorkingVmStatus(s.item.vmStatus))
            .slice(0, MAX_LIVE_ROOMS)
        for (const s of working) this.join(s.item.id)
    }

    watchChat(id: string, onChat: (m: MessageItem[] | null, e?: string) => void): () => void {
        this.watched = { id, onChat }
        this.join(id)
        void this.fetchChat()
        // a run saves its messages as it goes; events say when, this catches the rest
        if (this.chatPoll) clearInterval(this.chatPoll)
        this.chatPoll = setInterval(() => void this.fetchChat(), 5_000)
        this.chatPoll.unref?.()
        return () => {
            if (this.watched?.id !== id) return
            this.watched = null
            if (this.chatPoll) clearInterval(this.chatPoll)
            this.chatPoll = null
        }
    }

    private scheduleChat(): void {
        if (this.chatTimer) return
        this.chatTimer = setTimeout(() => {
            this.chatTimer = null
            void this.fetchChat()
        }, 1_000)
        this.chatTimer.unref?.()
    }

    private async fetchChat(): Promise<void> {
        const watched = this.watched
        if (!watched) return
        try {
            const data = await this.api(
                `/sessions/${encodeURIComponent(watched.id)}/messages?limit=40`
            )
            if (this.watched !== watched) return
            const rows: CloudMessageRow[] = Array.isArray(data?.messages) ? data.messages : []
            watched.onChat(convertCloudMessages(rows))
        } catch (err: any) {
            if (this.watched === watched) watched.onChat(null, err?.message)
        }
    }

    async answer(id: string, questionId: string, answer: string): Promise<string | void> {
        try {
            await this.api(`/sessions/${encodeURIComponent(id)}/question-answer`, {
                method: 'POST',
                body: JSON.stringify({ ...(questionId ? { questionId } : {}), answer }),
            })
            const state = this.sessions.get(id)
            if (state) {
                state.waiting = undefined
                state.item.needsAnswer = false
                this.options.onChange()
            }
        } catch (err: any) {
            return err?.message || 'The answer did not reach December cloud.'
        }
    }

    /** d: ends the run, like Esc on the web; the computer keeps its state */
    async interrupt(id: string): Promise<string | void> {
        if (this.socket?.connected) {
            this.socket.emit('stop_session', { sessionId: id })
            return
        }
        try {
            await this.api(`/sessions/${encodeURIComponent(id)}/stop`, { method: 'POST' })
        } catch (err: any) {
            return err?.message || 'The session did not stop.'
        }
    }

    /**
     * r: a message to the session, as the web sends it. It runs on December credits with the
     * session's own model and effort; a session that ran on the user's key keeps its model.
     */
    async reply(id: string, text: string): Promise<string | void> {
        if (!this.socket?.connected) return 'Not connected to December cloud.'
        let effort: string | undefined
        try {
            const data = await this.api(`/sessions/${encodeURIComponent(id)}?messageLimit=0`)
            effort = data?.session?.config?.effort
        } catch {
            // Intentionally swallowed: the server then uses the session's saved effort
        }
        this.join(id)
        this.socket.emit('send_prompt', {
            sessionId: id,
            projectId: id,
            prompt: text,
            billingSource: 'CREDITS',
            ...(effort ? { effort } : {}),
        })
    }

    /** O1-A: the changes on the session's computer, from the diff the web's Changes tab shows */
    async loadChanges(id: string): Promise<AgentFileChange[] | string> {
        try {
            const data = await this.api(`/sessions/${encodeURIComponent(id)}/diff`)
            return parseUnifiedDiff(String(data?.gitDiff ?? ''))
        } catch (err: any) {
            return err?.message || 'The changes could not load.'
        }
    }

    /** O9: archived as on the web; it leaves the list */
    async archive(id: string): Promise<string | void> {
        try {
            await this.api(`/sessions/${encodeURIComponent(id)}/archive`, {
                method: 'PATCH',
                body: JSON.stringify({}),
            })
            this.sessions.delete(id)
            this.options.onChange()
        } catch (err: any) {
            return err?.message || 'The session was not archived.'
        }
    }

    /** O8-A: the list once, without the socket (`december agents ls`) */
    async fetchOnce(): Promise<CloudSessionState[]> {
        this.stopped = false
        await this.fetchList()
        this.stopped = true
        return this.list()
    }

    /** O8-A: the newest messages of a session, once */
    async fetchMessages(id: string, limit = 40): Promise<MessageItem[]> {
        const data = await this.api(`/sessions/${encodeURIComponent(id)}/messages?limit=${limit}`)
        const rows: CloudMessageRow[] = Array.isArray(data?.messages) ? data.messages : []
        return convertCloudMessages(rows)
    }

    /** O8-A: one message from a script: connect, send, then let the socket go */
    async sendOnce(id: string, text: string): Promise<string | void> {
        this.stopped = false
        this.connect()
        const socket = this.socket!
        const connected = await new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(false), REQUEST_TIMEOUT_MS)
            socket.once('connect', () => {
                clearTimeout(timer)
                resolve(true)
            })
        })
        if (!connected) {
            this.stop()
            return 'December cloud is not reachable right now.'
        }
        const error = await this.reply(id, text)
        // give the socket a moment to flush the message before it closes
        await new Promise((resolve) => setTimeout(resolve, 500))
        this.stop()
        return error
    }

    webUrl(id: string): string {
        return `${this.options.appUrl}/sessions/${encodeURIComponent(id)}`
    }
}
