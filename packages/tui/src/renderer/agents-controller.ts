import { THEME } from '../theme'

import {
    AgentsView,
    agentTabs,
    canArchiveAgent,
    collapseRecent,
    filterAgentRows,
    orderAgentRows,
    outcomeLine,
    type AgentFileChange,
    type AgentGrouping,
    type AgentRow,
    type AgentsConfirm,
    type AgentsMode,
    type AgentsTab,
} from './views/agents-view'
import { MessageLineCache } from './views/message-line-cache'

import type { ScreenBuffer } from './buffer'
import type { FormattedLine } from './views/markdown'
import type { MessageItem } from './views/message-list-view'

/** an answer to the prompt a session waits on: an option (0-based) or typed text */
export type AgentAnswer = { index: number } | { text: string }

/**
 * Where the agent view gets its sessions and sends what the user does (V2-A, C2-A).
 * The CLI implements it: local sessions over a socket per process, cloud sessions over the
 * server's socket. Every action resolves to an error sentence, or nothing when it worked.
 */
export interface AgentsSource {
    /** starts watching; `onRows` gets the whole list each time it changes */
    open(onRows: (rows: AgentRow[], notice?: string) => void): void
    close(): void
    /** the chat of one session, for the preview; returns a stop function */
    watchChat(
        row: AgentRow,
        onChat: (messages: MessageItem[] | null, error?: string) => void
    ): () => void
    answer(row: AgentRow, waitingKey: string, answer: AgentAnswer): Promise<string | void>
    interrupt(row: AgentRow): Promise<string | void>
    reply(row: AgentRow, text: string): Promise<string | void>
    /** a closed local session: resume it in this terminal */
    resume(row: AgentRow): Promise<string | void>
    /** cloud: the session's page on the web */
    openWeb(row: AgentRow): string | void
    /** p: the session's pull request in the browser */
    openPullRequest(row: AgentRow): string | void
    /** O1-A: the files the session changed, or an error sentence */
    loadChanges(row: AgentRow): Promise<AgentFileChange[] | string>
    /** O9: a cloud session is archived as on the web; a local one leaves the list */
    archive(row: AgentRow): Promise<string | void>
    /** a finished session was looked at: it moves from Done to Recent */
    markSeen(row: AgentRow): void
}

export interface AgentsControllerHost {
    render(): void
    toast(message: string, variant?: 'success' | 'error' | 'info'): void
    /** leave the view (back to the chat) */
    close(): void
}

const KEY_UP = new Set(['\x1b[A', 'k'])
const KEY_DOWN = new Set(['\x1b[B', 'j'])
const KEY_ENTER = new Set(['\r', '\n'])
const KEY_BACKSPACE = new Set(['\x7f', '\b'])
/** the Changes tab reloads this often while it shows */
const CHANGES_REFRESH_MS = 5_000
/** O3-A: "All caught up" shows this long */
const CAUGHT_UP_MS = 5_000

type PendingConfirm = AgentsConfirm & { ids: string[] }

export class AgentsController {
    private rows: AgentRow[] = []
    private notice?: string
    private selectedId: string | null = null
    private windowStart = 0
    private mode: AgentsMode = 'list'
    private previewToggled: boolean | null = null
    private reply: { text: string; purpose: 'reply' | 'answer' } | null = null
    private search: { query: string; editing: boolean } | null = null
    private confirm: PendingConfirm | null = null
    /** O4-A */
    private readonly marked = new Set<string>()
    /** O5-A */
    private grouping: AgentGrouping = 'state'
    /** O1-A */
    private tab: AgentsTab = 'chat'
    private changes: {
        id: string
        files: AgentFileChange[]
        loading: boolean
        error?: string
        at: number
    } | null = null
    private caughtUpUntil = 0
    /** L1-A: Enter on "… N more" shows every Recent row */
    private recentExpanded = false
    /** L8-A: the outcome line of finished sessions, by row id and its last change */
    private readonly outcomes = new Map<string, { text: string; failed?: boolean } | null>()
    private outcomeFor: string | null = null
    private stopOutcome: (() => void) | null = null
    private chat: MessageItem[] = []
    private chatError?: string
    private chatLoading = false
    private chatFor: string | null = null
    private stopChat: (() => void) | null = null
    private readonly lineCache = new MessageLineCache()
    private ticker: ReturnType<typeof setInterval> | null = null
    private loading = true
    private busy = false
    isOpen = false

    constructor(
        private readonly source: AgentsSource,
        private readonly host: AgentsControllerHost
    ) {}

    /** opens the list; `needsYou` selects the first session waiting on the user */
    open(options?: { needsYou?: boolean }): void {
        this.isOpen = true
        this.mode = 'list'
        this.reply = null
        this.search = null
        this.confirm = null
        this.marked.clear()
        this.tab = 'chat'
        this.changes = null
        this.recentExpanded = false
        this.loading = true
        this.pendingNeedsYou = Boolean(options?.needsYou)
        this.source.open((rows, notice) => this.setRows(rows, notice))
        this.ticker = setInterval(() => {
            this.refreshChanges()
            this.host.render()
        }, 1000)
        this.ticker.unref?.()
        this.host.render()
    }

    close(): void {
        if (!this.isOpen) return
        this.isOpen = false
        const row = this.selected()
        if (row && (row.state === 'done' || row.state === 'failed')) this.source.markSeen(row)
        this.stopChat?.()
        this.stopChat = null
        this.chatFor = null
        this.stopOutcome?.()
        this.stopOutcome = null
        this.outcomeFor = null
        if (this.ticker) clearInterval(this.ticker)
        this.ticker = null
        this.source.close()
    }

    private pendingNeedsYou = false

    private setRows(rows: AgentRow[], notice?: string): void {
        this.rows = orderAgentRows(rows, this.grouping)
        this.notice = notice
        const ids = new Set(this.rows.map((r) => r.id))
        for (const id of [...this.marked]) if (!ids.has(id)) this.marked.delete(id)
        this.loading = false
        if (this.pendingNeedsYou) {
            const first = this.rows.find((r) => r.state === 'waiting')
            if (first) this.selectedId = first.id
            this.pendingNeedsYou = false
        }
        const visible = this.visibleRows()
        if (!this.selectedId || !visible.some((r) => r.id === this.selectedId)) {
            this.selectedId = visible[0]?.id ?? null
        }
        if (this.confirm && !this.confirm.ids.some((id) => ids.has(id))) this.confirm = null
        if (this.reply?.purpose === 'answer' && !this.selected()?.waiting) this.reply = null
        this.syncChat()
        this.refreshChanges()
        this.host.render()
    }

    private visibleRows(): AgentRow[] {
        if (this.search?.query) return filterAgentRows(this.rows, this.search.query)
        if (this.grouping === 'state' && !this.recentExpanded) {
            return collapseRecent(this.rows, Date.now())
        }
        return this.rows
    }

    /** L8-A: loads the selected finished session's chat once for its outcome line */
    private syncOutcome(): void {
        const row = this.selected()
        const want =
            row &&
            this.mode === 'list' &&
            !row.more &&
            !this.previewShown() &&
            (row.state === 'done' || row.state === 'failed')
                ? row
                : null
        const key = want ? `${want.id}@${want.updatedAt}` : null
        if (key === this.outcomeFor) return
        this.stopOutcome?.()
        this.stopOutcome = null
        this.outcomeFor = key
        if (!want || !key || this.outcomes.has(key)) return
        let done = false
        const stop = this.source.watchChat(want, (messages) => {
            if (done || this.outcomeFor !== key || !messages) return
            done = true
            this.outcomes.set(key, outcomeLine(messages))
            this.stopOutcome?.()
            this.stopOutcome = null
            this.host.render()
        })
        if (done) stop()
        else this.stopOutcome = stop
    }

    private selected(): AgentRow | undefined {
        return this.visibleRows().find((r) => r.id === this.selectedId)
    }

    /** the preview follows the selected session live (U2-A) */
    private syncChat(width?: number): void {
        const row = this.selected()
        const wantPreview = row && !row.more && (this.mode === 'follow' || this.previewShown(width))
        const key = wantPreview && row ? `${row.id}` : null
        if (key === this.chatFor) return
        this.stopChat?.()
        this.stopChat = null
        this.chatFor = key
        this.chat = []
        this.chatError = undefined
        this.lineCache.clear()
        if (!row || !key) return
        this.chatLoading = true
        this.stopChat = this.source.watchChat(row, (messages, error) => {
            if (this.chatFor !== key) return
            this.chatLoading = false
            this.chatError = error
            if (messages) this.chat = messages
            this.host.render()
        })
    }

    private lastWidth = 100

    /** the peek under the list: Space opens it, at any width */
    private previewShown(_width = this.lastWidth): boolean {
        return this.previewToggled === true
    }

    /** the number of sessions waiting on the user, for the status row (V8-A) */
    waitingCount(): number {
        return this.rows.filter((r) => r.state === 'waiting' && !r.here).length
    }

    render(buffer: ScreenBuffer, width: number, height: number): void {
        this.lastWidth = width
        this.syncChat(width)
        this.syncOutcome()
        const rows = this.visibleRows()
        const selectedIndex = Math.max(
            0,
            rows.findIndex((r) => r.id === this.selectedId)
        )
        const row = rows[selectedIndex]
        let previewLines: FormattedLine[] = []
        if (row && this.chatFor === row.id && this.chat.length > 0) {
            const contentWidth = Math.max(
                20,
                width - THEME.padding.paddingLeft - THEME.padding.paddingRight
            )
            previewLines = this.lineCache.getLines(this.chat, contentWidth, {
                liveTurn: row.state === 'working' || row.state === 'waiting',
                now: Date.now(),
                awaitingApproval: row.waiting?.kind === 'approval',
            })
        }
        const tab = row && agentTabs(row).includes(this.tab) ? this.tab : 'chat'
        AgentsView.render(buffer, {
            x: 0,
            y: 0,
            width,
            height,
            rows,
            allRows: this.rows,
            selectedIndex,
            windowStart: this.windowStart,
            mode: this.mode,
            previewLines,
            previewLoading: this.chatLoading,
            previewError: this.chatError,
            previewShown: this.previewShown(width),
            reply:
                this.mode === 'follow' && !this.reply ? { text: '', purpose: 'reply' } : this.reply,
            search: this.search,
            confirm: this.confirm,
            marked: this.marked,
            grouping: this.grouping,
            tab,
            changes:
                row && this.changes?.id === row.id
                    ? {
                          files: this.changes.files,
                          loading: this.changes.loading,
                          error: this.changes.error,
                      }
                    : { files: [], loading: true },
            caughtUp: Date.now() < this.caughtUpUntil,
            answerLine: this.outcomeFor ? (this.outcomes.get(this.outcomeFor) ?? null) : null,
            notice: this.notice,
            cloudLoading: this.loading,
        })
    }

    handlePaste(text: string): boolean {
        const clean = text.replace(/\r?\n/g, ' ')
        if (this.reply || this.mode === 'follow') {
            this.reply = this.reply ?? { text: '', purpose: 'reply' }
            this.reply.text += clean
            this.host.render()
            return true
        }
        if (this.search?.editing) {
            this.search.query += clean
            this.host.render()
            return true
        }
        return false
    }

    handleKey(key: string): void {
        const row = this.selected()

        if (this.confirm) {
            const confirm = this.confirm
            this.confirm = null
            if (key === 'y' || key === 'Y') void this.runConfirmed(confirm)
            this.host.render()
            return
        }

        // typing into the reply box (U4-A) or the follow view's prompt box (C4-A)
        if (this.reply || (this.mode === 'follow' && this.isTypingKey(key))) {
            this.reply = this.reply ?? { text: '', purpose: 'reply' }
            if (key === '\x1b') {
                this.reply = null
                if (this.mode === 'follow') this.mode = 'list'
                this.host.render()
                return
            }
            if (KEY_ENTER.has(key)) {
                this.sendReply()
                return
            }
            if (KEY_BACKSPACE.has(key)) {
                this.reply.text = [...this.reply.text].slice(0, -1).join('')
                this.host.render()
                return
            }
            if (this.isTypingKey(key)) {
                this.reply.text += key
                this.host.render()
            }
            return
        }

        if (this.search?.editing) {
            if (key === '\x1b') {
                this.search = null
            } else if (KEY_ENTER.has(key)) {
                this.search.editing = false
                if (!this.search.query) this.search = null
            } else if (KEY_BACKSPACE.has(key)) {
                this.search.query = [...this.search.query].slice(0, -1).join('')
            } else if (this.isTypingKey(key)) {
                this.search.query += key
            }
            this.reselect()
            this.host.render()
            return
        }

        if (key === '\x1b') {
            if (this.mode === 'follow') {
                this.mode = 'list'
            } else if (this.marked.size > 0) {
                this.marked.clear()
            } else if (this.search) {
                this.search = null
                this.reselect()
            } else {
                this.host.close()
                return
            }
            this.host.render()
            return
        }

        if (this.mode === 'list' && (KEY_UP.has(key) || KEY_DOWN.has(key))) {
            this.move(KEY_UP.has(key) ? -1 : 1)
            return
        }
        if (this.mode === 'list' && key === '\t') {
            const rows = this.visibleRows()
            const at = rows.findIndex((r) => r.id === this.selectedId)
            const next = [...rows.slice(at + 1), ...rows.slice(0, at + 1)].find(
                (r) => r.state === 'waiting'
            )
            if (next) this.select(next.id)
            else this.host.toast('No session is waiting on you.', 'info')
            return
        }
        if (this.mode === 'list' && key === '/') {
            this.search = { query: this.search?.query ?? '', editing: true }
            this.host.render()
            return
        }
        if (this.mode === 'list' && key === ' ') {
            this.previewToggled = !this.previewShown()
            this.host.render()
            return
        }
        if (this.mode === 'list' && (key === 'g' || key === 'G')) {
            this.grouping = this.grouping === 'state' ? 'repo' : 'state'
            this.rows = orderAgentRows(this.rows, this.grouping)
            this.host.render()
            return
        }
        if (!row) return
        if (row.more) {
            if (KEY_ENTER.has(key)) this.expandRecent()
            return
        }

        if (this.mode === 'list' && (key === 'x' || key === 'X')) {
            if (this.marked.has(row.id)) this.marked.delete(row.id)
            else this.marked.add(row.id)
            this.move(1)
            this.host.render()
            return
        }
        if (this.mode === 'list' && this.marked.size > 0) {
            this.handleMarkedKey(key)
            return
        }
        if (this.mode === 'list' && (key === 'c' || key === 'C')) {
            const tabs = agentTabs(row)
            if (tabs.length < 2 || !this.previewShown()) return
            const at = Math.max(0, tabs.indexOf(this.tab))
            this.tab = tabs[(at + 1) % tabs.length]!
            this.refreshChanges(true)
            this.host.render()
            return
        }
        if (key === 'p' || key === 'P') {
            if (!row.prUrl) {
                this.host.toast('This session has no pull request.', 'info')
                return
            }
            const error = this.source.openPullRequest(row)
            if (error) this.host.toast(error, 'error')
            return
        }
        if (this.mode === 'list' && (key === 'a' || key === 'A')) {
            if (!canArchiveAgent(row)) {
                this.host.toast(
                    row.live && row.place === 'local'
                        ? 'This session is open in a terminal.'
                        : 'Stop the session first, then archive it.',
                    'info'
                )
                return
            }
            this.confirm = { action: 'archive', count: 1, ids: [row.id] }
            this.host.render()
            return
        }

        if (/^[1-9]$/.test(key) && row.waiting) {
            const n = Number(key)
            const options = row.waiting.options.length
            if (n <= options) {
                const key2 = row.waiting.key
                void this.answer(
                    row,
                    () => this.source.answer(row, key2, { index: n - 1 }),
                    `Answered: ${row.waiting.options[n - 1]}`
                )
            } else if (n === options + 1 && row.waiting.allowText) {
                this.reply = { text: '', purpose: 'answer' }
                this.host.render()
            }
            return
        }
        if (key === 'r' || key === 'R') {
            if (row.place === 'local' && (row.here || !row.live)) {
                this.host.toast(
                    row.here
                        ? 'This is the session in this terminal: type in its prompt box.'
                        : 'This session is closed. Press enter to resume it here.',
                    'info'
                )
                return
            }
            this.reply = { text: '', purpose: 'reply' }
            this.host.render()
            return
        }
        if (key === 'd' || key === 'D') {
            if (row.state === 'working' || row.state === 'waiting') {
                this.confirm = { action: 'stop', count: 1, ids: [row.id] }
                this.host.render()
            } else {
                this.host.toast('That session is not working.', 'info')
            }
            return
        }
        if (key === 'o' || key === 'O') {
            if (row.place !== 'cloud') {
                this.host.toast('Only cloud sessions open on the web.', 'info')
                return
            }
            const error = this.source.openWeb(row)
            if (error) this.host.toast(error, 'error')
            return
        }
        if (this.mode === 'list' && KEY_ENTER.has(key)) {
            this.openRow(row)
            return
        }
    }

    /** L1-A: shows every Recent row; the selection goes to the first one that was hidden */
    private expandRecent(): void {
        const before = this.visibleRows()
        const at = before.findIndex((r) => r.more)
        this.recentExpanded = true
        const after = this.visibleRows()
        const next = after[Math.max(0, at)]
        if (next) this.select(next.id)
        this.host.render()
    }

    private isTypingKey(key: string): boolean {
        if (!key || key.startsWith('\x1b')) return false
        return [...key].every((ch) => ch >= ' ' && ch !== '\x7f')
    }

    private openRow(row: AgentRow): void {
        if (row.here) {
            this.host.close()
            return
        }
        if (row.place === 'local' && !row.live) {
            void this.source.resume(row).then((error) => {
                if (error) this.host.toast(error, 'error')
                else this.host.close()
            })
            return
        }
        // a session in another terminal, or in the cloud: a live chat here (C4-A)
        this.mode = 'follow'
        this.reply = null
        this.syncChat()
        this.host.render()
    }

    private sendReply(): void {
        const row = this.selected()
        const reply = this.reply
        if (!row || !reply) return
        const text = reply.text.trim()
        if (!text) return
        if (reply.purpose === 'answer' && row.waiting) {
            const waitingKey = row.waiting.key
            void this.answer(row, () => this.source.answer(row, waitingKey, { text }), 'Answered.')
        } else if (this.mode === 'list' && this.marked.size > 0) {
            const targets = this.rows.filter((r) => this.marked.has(r.id))
            void this.runEach(targets, (r) => this.source.reply(r, text), 'Sent to')
            this.marked.clear()
        } else {
            void this.run(() => this.source.reply(row, text), 'Sent.')
        }
        this.reply = null
        this.host.render()
    }

    /** runs one action and says how it went; true when it worked */
    private async run(action: () => Promise<string | void>, done: string): Promise<boolean> {
        if (this.busy) return false
        this.busy = true
        try {
            const error = await action()
            if (error) this.host.toast(error, 'error')
            else this.host.toast(done, 'success')
            return !error
        } catch (err: any) {
            this.host.toast(err?.message || 'That did not work.', 'error')
            return false
        } finally {
            this.busy = false
            this.host.render()
        }
    }

    /** O3-A: after an answer, go to the next session that waits, or say all are answered */
    private async answer(
        row: AgentRow,
        action: () => Promise<string | void>,
        done: string
    ): Promise<void> {
        const ok = await this.run(action, done)
        if (!ok || this.selectedId !== row.id || this.mode !== 'list') return
        const rows = this.visibleRows()
        const at = rows.findIndex((r) => r.id === row.id)
        const next = [...rows.slice(at + 1), ...rows.slice(0, Math.max(0, at))].find(
            (r) => r.state === 'waiting' && r.id !== row.id
        )
        if (next) this.select(next.id)
        else this.caughtUpUntil = Date.now() + CAUGHT_UP_MS
        this.host.render()
    }

    /** O4-A: one action on many sessions; one toast with how many it reached */
    private async runEach(
        rows: AgentRow[],
        action: (row: AgentRow) => Promise<string | void>,
        done: string
    ): Promise<void> {
        if (this.busy || rows.length === 0) return
        this.busy = true
        let ok = 0
        const errors: string[] = []
        try {
            const results = await Promise.allSettled(rows.map((r) => action(r)))
            for (const result of results) {
                if (result.status === 'rejected') {
                    errors.push(result.reason?.message || 'That did not work.')
                } else if (result.value) {
                    errors.push(result.value)
                } else {
                    ok += 1
                }
            }
        } finally {
            this.busy = false
        }
        const n = (k: number) => `${k} session${k === 1 ? '' : 's'}`
        if (errors.length === 0) this.host.toast(`${done} ${n(ok)}.`, 'success')
        else if (ok === 0) this.host.toast(errors[0]!, 'error')
        else this.host.toast(`${done} ${n(ok)}. ${n(errors.length)}: ${errors[0]}`, 'error')
        this.host.render()
    }

    private async runConfirmed(confirm: PendingConfirm): Promise<void> {
        const targets = this.rows.filter((r) => confirm.ids.includes(r.id))
        const single = targets.length === 1 && !this.marked.size
        if (confirm.action === 'stop') {
            if (single) await this.run(() => this.source.interrupt(targets[0]!), 'Stopped.')
            else await this.runEach(targets, (r) => this.source.interrupt(r), 'Stopped')
        } else if (single) {
            await this.run(() => this.source.archive(targets[0]!), 'Archived.')
        } else {
            await this.runEach(targets, (r) => this.source.archive(r), 'Archived')
        }
        this.marked.clear()
        this.host.render()
    }

    /** O4-A: r, d and a act on every marked row */
    private handleMarkedKey(key: string): void {
        const marked = this.rows.filter((r) => this.marked.has(r.id))
        if (key === 'r' || key === 'R') {
            this.reply = { text: '', purpose: 'reply' }
        } else if (key === 'd' || key === 'D') {
            const ids = marked
                .filter((r) => r.state === 'working' || r.state === 'waiting')
                .map((r) => r.id)
            if (ids.length === 0) {
                this.host.toast('None of the marked sessions is working.', 'info')
                return
            }
            this.confirm = { action: 'stop', count: ids.length, ids }
        } else if (key === 'a' || key === 'A') {
            const ids = marked.filter(canArchiveAgent).map((r) => r.id)
            if (ids.length === 0) {
                this.host.toast('None of the marked sessions has finished.', 'info')
                return
            }
            this.confirm = { action: 'archive', count: ids.length, ids }
        } else if (/^[1-9]$/.test(key) || KEY_ENTER.has(key)) {
            this.host.toast('Answer and open one at a time: press esc to clear the marks.', 'info')
            return
        } else {
            return
        }
        this.host.render()
    }

    /** O1-A: loads the selected session's changes while the Changes tab shows */
    private refreshChanges(force = false): void {
        const row = this.selected()
        if (!this.isOpen || !row || this.mode !== 'list' || this.tab !== 'changes') return
        if (!agentTabs(row).includes('changes') || !this.previewShown()) return
        const same = this.changes?.id === row.id
        if (same && this.changes!.loading) return
        if (same && !force && Date.now() - this.changes!.at < CHANGES_REFRESH_MS) return
        const id = row.id
        this.changes = {
            id,
            files: same ? this.changes!.files : [],
            loading: true,
            error: undefined,
            at: Date.now(),
        }
        void this.source
            .loadChanges(row)
            .then((result) => {
                if (this.changes?.id !== id) return
                this.changes =
                    typeof result === 'string'
                        ? { id, files: [], loading: false, error: result, at: Date.now() }
                        : { id, files: result, loading: false, at: Date.now() }
                this.host.render()
            })
            .catch((err: any) => {
                if (this.changes?.id !== id) return
                this.changes = {
                    id,
                    files: [],
                    loading: false,
                    error: err?.message || 'The changes could not load.',
                    at: Date.now(),
                }
                this.host.render()
            })
    }

    private move(delta: number): void {
        const rows = this.visibleRows()
        if (rows.length === 0) return
        const at = Math.max(
            0,
            rows.findIndex((r) => r.id === this.selectedId)
        )
        const next = Math.max(0, Math.min(rows.length - 1, at + delta))
        this.select(rows[next]!.id)
    }

    private select(id: string): void {
        if (id === this.selectedId) return
        const prev = this.selected()
        if (prev && (prev.state === 'done' || prev.state === 'failed')) this.source.markSeen(prev)
        this.selectedId = id
        this.confirm = null
        if (this.reply?.purpose === 'answer') this.reply = null
        this.syncChat()
        this.refreshChanges()
        this.host.render()
    }

    private reselect(): void {
        const rows = this.visibleRows()
        if (!rows.some((r) => r.id === this.selectedId)) this.selectedId = rows[0]?.id ?? null
        this.syncChat()
    }
}
