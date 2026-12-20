import { THEME } from '../../theme'
import { sliceToWidth, stringWidth } from '../cell'
import { drawText } from '../ui'

import { MenuFooterView, type MenuFooterItem } from './menu-footer-view'
import { drawInlineConfirm, drawPanelTitle, requestPanelCursor, type MetaPart } from './panel'

import type { ScreenBuffer } from '../buffer'
import type { FormattedLine } from './markdown'

/** where a session runs: a December process on this machine, or a December cloud computer */
export type AgentPlace = 'local' | 'cloud'

/**
 * waiting: a prompt waits on the user. working: a turn runs. done: the last turn ended.
 * failed: the last turn ended on an error. idle: nothing new (closed or already seen).
 */
export type AgentState = 'waiting' | 'working' | 'done' | 'failed' | 'idle'

export type AgentWaitKind = 'approval' | 'question' | 'plan'

/** the prompt a session waits on, with its options in menu order */
export interface AgentWaiting {
    /** changes with every new prompt, so an answer never lands on a later prompt */
    key: string
    kind: AgentWaitKind
    /** "Run this command?", the question, or "Approve this plan?" */
    title: string
    /** the command, file or plan summary */
    detail?: string
    options: string[]
    /** the prompt also takes a typed answer ("Type your own answer…") */
    allowText?: boolean
}

export interface AgentRow {
    /** unique across places: `local:<session>` or `cloud:<session>` */
    id: string
    sessionId: string
    place: AgentPlace
    title: string
    repo?: string
    branch?: string
    state: AgentState
    /** a December process has it open (local), or its computer runs (cloud) */
    live: boolean
    /** the session open in this terminal */
    here?: boolean
    /** U1-A: the chat's activity sentence while a turn runs */
    activity?: string
    waiting?: AgentWaiting
    /** U5-A: lines added and removed by the session, and its pull request */
    added?: number
    removed?: number
    pr?: number
    /** O2-A: the pull request's state, when known */
    prState?: AgentPrState
    prUrl?: string
    prTitle?: string
    /** O7-A: the preview header. The model's display name */
    model?: string
    /** time spent in turns */
    workedMs?: number
    /** cost so far in US cents, only when the price is known */
    costCents?: number
    tokens?: number
    /** epoch ms of the last change */
    updatedAt: number
    /** L1-A: the "… 8 more" row that stands for the hidden Recent rows */
    more?: number
}

export type AgentPrState = 'open' | 'draft' | 'merged' | 'closed'

/** O1-A: one file the session changed, for the Changes tab */
export interface AgentFileChange {
    path: string
    status?: 'added' | 'modified' | 'deleted'
    added: number
    removed: number
    /** the unified diff of the file, cut to a few hundred lines */
    diff?: string
}

/** O1-A: what the preview shows */
export type AgentsTab = 'chat' | 'changes' | 'pr'

/** the tabs a row has: changes need a running session or a cloud computer, PR a PR */
export function agentTabs(row: AgentRow): AgentsTab[] {
    const tabs: AgentsTab[] = ['chat']
    if (row.place === 'cloud' || row.live) tabs.push('changes')
    if (row.pr) tabs.push('pr')
    return tabs
}

/** O9: finished and not open in a terminal */
export function canArchiveAgent(row: AgentRow): boolean {
    if (row.state === 'working' || row.state === 'waiting') return false
    return row.place === 'cloud' || !row.live
}

/** O5-A: group rows by state (Needs you, Working…) or by repo */
export type AgentGrouping = 'state' | 'repo'

/** V6-A groups, in display order */
export const AGENT_GROUPS = ['Needs you', 'Working', 'Done', 'Recent'] as const
export type AgentGroup = (typeof AGENT_GROUPS)[number]

export function agentGroup(row: AgentRow): AgentGroup {
    switch (row.state) {
        case 'waiting':
            return 'Needs you'
        case 'working':
            return 'Working'
        case 'done':
        case 'failed':
            return row.live || row.place === 'cloud' ? 'Done' : 'Recent'
        default:
            return 'Recent'
    }
}

/** the group header a row sits under */
export function agentGroupLabel(row: AgentRow, by: AgentGrouping = 'state'): string {
    return by === 'repo' ? row.repo || 'No repo' : agentGroup(row)
}

/**
 * Rows in display order. By state: by group, then newest first. By repo (O5-A): the repo
 * with the most urgent session first, then within a repo by state and newest first.
 */
export function orderAgentRows(rows: AgentRow[], by: AgentGrouping = 'state'): AgentRow[] {
    const rank = (r: AgentRow) => AGENT_GROUPS.indexOf(agentGroup(r))
    // L5-A: in Needs you the longest wait goes first; elsewhere the newest
    const byState = (a: AgentRow, b: AgentRow) =>
        rank(a) - rank(b) ||
        (a.state === 'waiting' && b.state === 'waiting'
            ? a.updatedAt - b.updatedAt
            : b.updatedAt - a.updatedAt)
    if (by === 'state') return [...rows].sort(byState)
    const repos = new Map<string, { rank: number; latest: number }>()
    for (const r of rows) {
        const key = agentGroupLabel(r, 'repo')
        const info = repos.get(key) ?? { rank: AGENT_GROUPS.length, latest: 0 }
        info.rank = Math.min(info.rank, rank(r))
        info.latest = Math.max(info.latest, r.updatedAt)
        repos.set(key, info)
    }
    return [...rows].sort((a, b) => {
        const ka = agentGroupLabel(a, 'repo')
        const kb = agentGroupLabel(b, 'repo')
        if (ka !== kb) {
            const ia = repos.get(ka)!
            const ib = repos.get(kb)!
            return ia.rank - ib.rank || ib.latest - ia.latest || ka.localeCompare(kb)
        }
        return byState(a, b)
    })
}

/** markdown marks at the start of a line, and the bold and code marks in it */
function plainLine(text: string): string {
    return text
        .replace(/^\s*(#{1,6}\s+|[-*+]\s+|>\s*|\d+\.\s+)/, '')
        .replace(/\*\*|__|`/g, '')
        .replace(/\s+/g, ' ')
        .trim()
}

/**
 * L8-A: how a finished session ended, in one line: the first line of its last answer, or
 * its error. Nothing when the last turn has no answer.
 */
export function outcomeLine(
    messages: { role: string; content?: string }[]
): { text: string; failed?: boolean } | null {
    for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i]!
        if (m.role === 'user') return null
        if (m.role === 'error' && m.content?.trim()) {
            return { text: plainLine(m.content.trim().split('\n')[0]!), failed: true }
        }
        if (m.role === 'assistant' && m.content?.trim()) {
            // the first line of prose: headings, rules and code fences say little
            const raw = m.content.split('\n').filter((l) => l.trim())
            const prose = raw.find(
                (l) => !/^\s*(#{1,6}\s|```|[-=_*]{3,}\s*$|\|)/.test(l) && plainLine(l)
            )
            const line = plainLine(prose ?? raw[0] ?? '')
            if (line) return { text: line }
        }
    }
    return null
}

/** L1-A: Recent keeps this many rows from the last few days */
export const RECENT_SHOWN = 5
const RECENT_DAYS_MS = 3 * 24 * 60 * 60 * 1000

/**
 * L1-A: the Recent group keeps its newest rows of the last 3 days (at most 5). The rest
 * go behind one "… N more" row; Enter on it shows them all.
 */
export function collapseRecent(rows: AgentRow[], now: number): AgentRow[] {
    const recent = rows.filter((r) => agentGroup(r) === 'Recent')
    const kept = recent.filter((r) => now - r.updatedAt < RECENT_DAYS_MS).slice(0, RECENT_SHOWN)
    const hidden = recent.length - kept.length
    if (hidden === 0) return rows
    const keep = new Set(kept)
    const out = rows.filter((r) => agentGroup(r) !== 'Recent' || keep.has(r))
    out.push({
        id: 'more:recent',
        sessionId: '',
        place: 'local',
        title: `… ${hidden} more`,
        state: 'idle',
        live: false,
        updatedAt: 0,
        more: hidden,
    })
    return out
}

/**
 * V7 search: words match the title, repo, branch or activity. `s:needs`, `s:working`,
 * `s:done`, `s:cloud`, `s:local` filter by state or place, `r:<repo>` by repo.
 */
export function filterAgentRows(rows: AgentRow[], query: string): AgentRow[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (words.length === 0) return rows
    return rows.filter((row) =>
        words.every((word) => {
            if (word.startsWith('s:')) {
                const want = word.slice(2)
                if (want === 'cloud' || want === 'local') return row.place === want
                const group = agentGroup(row).toLowerCase()
                return group.startsWith(want) || row.state.startsWith(want)
            }
            if (word.startsWith('r:')) return (row.repo || '').toLowerCase().includes(word.slice(2))
            const hay = [row.title, row.repo, row.branch, row.activity, row.place]
                .filter(Boolean)
                .join(' ')
                .toLowerCase()
            return hay.includes(word)
        })
    )
}

/** "now", "45s", "12m", "3h", "2d" */
export function formatAgentAge(ms: number): string {
    const s = Math.max(0, Math.floor(ms / 1000))
    if (s < 10) return 'now'
    if (s < 60) return `${s}s`
    const m = Math.floor(s / 60)
    if (m < 60) return `${m}m`
    const h = Math.floor(m / 60)
    if (h < 24) return `${h}h`
    return `${Math.floor(h / 24)}d`
}

/** the right side of a row before the age: U1-A activity, U5-A outcome, or the state word */
export function agentRowMeta(row: AgentRow): MetaPart[] {
    if (row.state === 'waiting') {
        return [{ text: row.waiting?.kind ?? 'waiting', color: THEME.colors.warning }]
    }
    if (row.state === 'working') {
        return [{ text: row.activity || 'Working', color: THEME.colors.muted }]
    }
    if (row.state === 'failed') return [{ text: 'failed', color: THEME.colors.error }]
    const parts: MetaPart[] = []
    if (row.added || row.removed) {
        parts.push({ text: `+${row.added ?? 0}`, color: THEME.colors.success })
        parts.push({ text: ' ', color: THEME.colors.muted })
        parts.push({ text: `-${row.removed ?? 0}`, color: THEME.colors.error })
    }
    if (row.pr) {
        if (parts.length) parts.push({ text: ' · ', color: THEME.colors.muted })
        parts.push(prPart(row))
    }
    if (parts.length === 0 && row.state === 'done') {
        parts.push({ text: 'done', color: THEME.colors.muted })
    }
    return parts
}

/** O2-A: the PR number coloured by its state, or "merged" */
export function prPart(row: AgentRow): MetaPart {
    switch (row.prState) {
        case 'merged':
            return { text: 'merged', color: THEME.colors.muted }
        case 'open':
            return { text: `#${row.pr}`, color: THEME.colors.success }
        case 'draft':
        case 'closed':
            return { text: `#${row.pr}`, color: THEME.colors.dim }
        default:
            return { text: `#${row.pr}`, color: THEME.colors.muted }
    }
}

/** "$0.82", "<$0.01" */
export function formatAgentCost(cents: number): string {
    if (cents < 1) return '<$0.01'
    return `$${(cents / 100).toFixed(2)}`
}

/** "45k tokens", "1.2M tokens" */
export function formatAgentTokens(tokens: number): string {
    if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}M tokens`
    if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k tokens`
    return `${tokens} tokens`
}

/** O7-A: "Opus 5.5 · 14m · $0.82 · other terminal · december · main" */
export function previewHeaderMeta(row: AgentRow): string {
    const parts: string[] = []
    if (row.model) parts.push(row.model)
    if (row.workedMs && row.workedMs >= 60_000) parts.push(formatAgentAge(row.workedMs))
    if (row.costCents !== undefined && row.costCents > 0) parts.push(formatAgentCost(row.costCents))
    else if (row.tokens) parts.push(formatAgentTokens(row.tokens))
    const place = agentPlaceText(row, true)
    if (place) parts.push(place)
    return parts.join(' · ')
}

/** "cloud · december · main", "this terminal · december · main" */
export function agentPlaceText(row: AgentRow, includeWhere: boolean): string {
    const where =
        row.place === 'cloud'
            ? 'cloud'
            : row.here
              ? 'this terminal'
              : row.live
                ? 'other terminal'
                : ''
    const parts = [includeWhere ? where : row.place === 'cloud' ? 'cloud' : '']
    if (row.repo) parts.push(row.repo)
    if (row.branch) parts.push(row.branch)
    return parts.filter(Boolean).join(' · ')
}

function dotFor(row: AgentRow, now: number): { color: string; visible: boolean } {
    switch (row.state) {
        case 'waiting':
            return { color: THEME.colors.warning, visible: true }
        case 'working':
            // the 1 Hz blink of running steps in the chat
            return { color: THEME.colors.text, visible: Math.floor(now / 1000) % 2 === 0 }
        case 'done':
            return { color: THEME.colors.text, visible: true }
        case 'failed':
            return { color: THEME.colors.error, visible: true }
        default:
            return { color: THEME.colors.dim, visible: true }
    }
}

export type AgentsMode = 'list' | 'follow'

export interface AgentsConfirm {
    action: 'stop' | 'archive'
    count: number
}

function confirmText(confirm: AgentsConfirm): string {
    const verb = confirm.action === 'stop' ? 'Stop' : 'Archive'
    return `[${verb}${confirm.count > 1 ? ` ${confirm.count}` : ''}? y/n]`
}

export interface AgentsViewProps {
    x?: number
    y: number
    width: number
    height: number
    /** rows after the search filter, in display order */
    rows: AgentRow[]
    /** all rows, for the counts in the title */
    allRows: AgentRow[]
    selectedIndex: number
    windowStart: number
    mode: AgentsMode
    /** the selected session's chat, laid out by the chat's own line cache (U2-A) */
    previewLines: FormattedLine[]
    previewLoading?: boolean
    previewError?: string
    /** the peek under the list: hidden until Space, so the list has the screen */
    previewShown: boolean
    /** the reply box under the preview (U4-A), or a typed answer to a question */
    reply?: { text: string; purpose: 'reply' | 'answer' } | null
    search?: { query: string; editing: boolean } | null
    /** the inline y/n on the selected row: stop or archive, for one or for the marked rows */
    confirm?: AgentsConfirm | null
    /** O4-A: ids of the marked rows */
    marked?: ReadonlySet<string>
    /** O5-A */
    grouping?: AgentGrouping
    /** O1-A: the preview's tab, and the selected session's changed files */
    tab?: AgentsTab
    changes?: { files: AgentFileChange[]; loading?: boolean; error?: string }
    /** O3-A: the last waiting prompt was answered */
    caughtUp?: boolean
    /** L8-A: the first line of the selected finished session's last answer, or its error */
    answerLine?: { text: string; failed?: boolean } | null
    /** a line under the title: "Cloud sessions could not load" */
    notice?: string
    cloudLoading?: boolean
    now?: number
}

/** U6: the repo column needs this many columns */
const PLACE_MIN_WIDTH = 90
/** U6: below this the footer drops keys from the right */
export const AGENTS_PREVIEW_MIN_WIDTH = 60

function cut(text: string, width: number): string {
    if (width <= 0) return ''
    if (stringWidth(text) <= width) return text
    return sliceToWidth(text, Math.max(0, width - 1)) + '…'
}

/** the prompt block under the preview: the title, the detail, numbered options */
export function waitingLines(waiting: AgentWaiting, width: number): FormattedLine[] {
    const lines: FormattedLine[] = []
    lines.push([{ text: cut(waiting.title, width), style: { fg: THEME.colors.text } }])
    if (waiting.detail) {
        for (const raw of waiting.detail.split('\n').slice(0, 4)) {
            lines.push([{ text: cut(`  ${raw}`, width), style: { fg: THEME.colors.muted } }])
        }
    }
    waiting.options.forEach((opt, i) => {
        lines.push([
            { text: `  ${i + 1}. `, style: { fg: THEME.colors.brand } },
            { text: cut(opt, width - 6), style: { fg: THEME.colors.text } },
        ])
    })
    if (waiting.allowText) {
        lines.push([
            { text: `  ${waiting.options.length + 1}. `, style: { fg: THEME.colors.brand } },
            { text: 'Type your own answer…', style: { fg: THEME.colors.dim } },
        ])
    }
    return lines
}

const TAB_NAMES: Record<AgentsTab, string> = { chat: 'chat', changes: 'changes', pr: 'PR' }

export function agentsFooterItems(props: {
    mode: AgentsMode
    row?: AgentRow
    reply?: AgentsViewProps['reply']
    search?: AgentsViewProps['search']
    confirm?: AgentsConfirm | null
    narrow?: boolean
    /** O4-A: how many rows are marked */
    marked?: number
    tab?: AgentsTab
    /** the preview shows, so c can change its tab */
    previewShown?: boolean
}): MenuFooterItem[] {
    if (props.confirm) {
        const n = props.confirm.count > 1 ? ` ${props.confirm.count}` : ''
        return [
            { key: 'y', label: `${props.confirm.action}${n}` },
            { key: 'n/esc', label: 'cancel' },
        ]
    }
    if (props.reply) {
        return [
            { key: 'enter', label: props.reply.purpose === 'answer' ? 'answer' : 'send' },
            { key: 'esc', label: 'cancel' },
        ]
    }
    if (props.search?.editing) {
        return [
            { key: 'enter', label: 'confirm search' },
            { key: 'esc', label: 'clear' },
        ]
    }
    const row = props.row
    const list = props.mode === 'list'
    if (list && row?.more) {
        return [
            { key: '↑/↓', label: 'navigate' },
            { key: 'enter', label: 'show all' },
            { key: '/', label: 'search' },
            { key: 'esc', label: 'close' },
        ]
    }
    if (list && props.marked) {
        const n = props.marked
        return [
            { key: '↑/↓', label: 'navigate' },
            { key: 'x', label: 'mark' },
            { key: 'r', label: `message ${n}` },
            { key: 'd', label: `stop ${n}` },
            { key: 'a', label: `archive ${n}` },
            { key: 'esc', label: 'clear marks' },
        ]
    }
    // the keys most used; tab, g, p, a, o and x are in the docs
    const items: MenuFooterItem[] = []
    if (list) items.push({ key: '↑/↓', label: 'navigate' })
    if (row?.waiting) {
        const n = row.waiting.options.length + (row.waiting.allowText ? 1 : 0)
        items.push({ key: n > 1 ? `1-${n}` : '1', label: 'answer' })
    }
    if (list && row) items.push({ key: 'enter', label: 'open' })
    if (list && row) {
        items.push({ key: 'space', label: props.previewShown ? 'hide' : 'peek' })
    }
    if (list && row && props.previewShown) {
        const tabs = agentTabs(row)
        if (tabs.length > 1) {
            const at = Math.max(0, tabs.indexOf(props.tab ?? 'chat'))
            items.push({ key: 'c', label: TAB_NAMES[tabs[(at + 1) % tabs.length]!] })
        }
    }
    if (row && (row.place === 'cloud' || (row.live && !row.here))) {
        items.push({ key: 'r', label: 'reply' })
    }
    if (row && (row.state === 'working' || row.state === 'waiting')) {
        items.push({ key: 'd', label: 'stop' })
    }
    if (list) items.push({ key: '/', label: 'search' })
    if (row?.place === 'cloud' && props.mode === 'follow') items.push({ key: 'o', label: 'web' })
    items.push({ key: 'esc', label: props.mode === 'follow' ? 'back' : 'close' })
    return items
}

export const AgentsView = {
    render(buffer: ScreenBuffer, props: AgentsViewProps): void {
        const left = (props.x ?? 0) + THEME.padding.paddingLeft
        const width = Math.max(
            20,
            props.width - THEME.padding.paddingLeft - THEME.padding.paddingRight
        )
        const now = props.now ?? Date.now()
        const bottom = props.y + props.height
        const selected = props.rows[props.selectedIndex]
        const footerY = bottom - 1
        let y = props.y + 1

        // Title with the counts on the right (A5)
        const need = props.allRows.filter((r) => r.state === 'waiting').length
        const work = props.allRows.filter((r) => r.state === 'working').length
        const counts =
            props.caughtUp && need === 0
                ? 'All caught up'
                : [need ? `${need} need you` : '', work ? `${work} working` : '']
                      .filter(Boolean)
                      .join('  ')
        if (props.mode === 'follow' && selected) {
            drawPanelTitle(buffer, { x: left, y, title: cut(selected.title, width - 30) })
            const place = agentPlaceText(selected, true)
            drawText(buffer, place, {
                x: left + width - stringWidth(place),
                y,
                style: { fg: THEME.colors.dim },
            })
        } else {
            drawPanelTitle(buffer, { x: left, y, title: 'Agents' })
            if (counts) {
                const cx = left + width - stringWidth(counts) - (need ? 2 : 0)
                if (need) {
                    drawText(buffer, THEME.glyphs.status, {
                        x: cx,
                        y,
                        style: { fg: THEME.colors.warning },
                    })
                }
                drawText(buffer, counts, {
                    x: cx + (need ? 2 : 0),
                    y,
                    style: { fg: THEME.colors.muted },
                })
            }
        }
        y += 1

        // Search row as in /resume, or a notice
        if (props.mode === 'list' && props.search) {
            drawText(buffer, 'Search: ', { x: left, y, style: { fg: THEME.colors.muted } })
            drawText(buffer, props.search.query || '', {
                x: left + 8,
                y,
                style: { fg: THEME.colors.text },
            })
            y += 1
        } else if (props.notice) {
            drawText(buffer, cut(props.notice, width), {
                x: left,
                y,
                style: { fg: THEME.colors.dim },
            })
            y += 1
        }
        y += 1

        const narrow = props.width < AGENTS_PREVIEW_MIN_WIDTH
        const showPlace = props.width >= PLACE_MIN_WIDTH

        // Reserve the bottom: footer (1) + gap (1) + reply box (3 + gap)
        // L7-A: in the list the reply line opens under the row; follow keeps the box
        const boxReply = props.mode === 'follow' ? props.reply : null
        const replyRows = boxReply ? 4 : 0
        const listBottom = footerY - 1 - replyRows

        if (props.mode === 'list') {
            const showPreview = props.previewShown && Boolean(selected)
            // the list takes what it needs, up to half the room when a preview shows
            const room = listBottom - y
            const groupsShown = new Set(props.rows.map(agentGroup)).size
            const want = props.rows.length + groupsShown
            const listRows = showPreview
                ? Math.min(want, Math.max(4, Math.floor(room * 0.45)))
                : room
            const listEnd = y + listRows
            if (props.rows.length === 0) {
                drawText(
                    buffer,
                    props.search?.query
                        ? '  No sessions match.'
                        : props.cloudLoading
                          ? '  Loading sessions…'
                          : '  No sessions yet.',
                    { x: left, y, style: { fg: THEME.colors.muted } }
                )
            } else {
                drawRows(buffer, props, { left, width, y, end: listEnd, now, showPlace })
            }
            y = listEnd + 1
            if (showPreview && selected && y < listBottom - 2) {
                drawText(buffer, '─'.repeat(width), {
                    x: left,
                    y,
                    style: { fg: THEME.colors.border },
                })
                y += 1
                // O7-A: model, time, cost and place on the right; the title keeps 20 cells
                let meta = previewHeaderMeta(selected)
                if (stringWidth(meta) > width - 22) {
                    meta = cut(agentPlaceText(selected, true), Math.max(0, width - 22))
                }
                drawText(buffer, cut(selected.title, width - stringWidth(meta) - 2), {
                    x: left,
                    y,
                    style: { fg: THEME.colors.text },
                })
                drawText(buffer, meta, {
                    x: left + width - stringWidth(meta),
                    y,
                    style: { fg: THEME.colors.dim },
                })
                y += 1
                // O1-A: Chat / Changes / PR, the open one in white
                const tabs = agentTabs(selected)
                const tab = tabs.includes(props.tab ?? 'chat') ? (props.tab ?? 'chat') : 'chat'
                if (tabs.length > 1) {
                    let tx = left
                    for (const t of tabs) {
                        let label = t === 'chat' ? 'Chat' : t === 'changes' ? 'Changes' : 'PR'
                        if (t === 'changes' && props.changes?.files.length) {
                            label += ` ${props.changes.files.length}`
                        }
                        tx = drawText(buffer, label, {
                            x: tx,
                            y,
                            style: { fg: t === tab ? THEME.colors.text : THEME.colors.dim },
                        }).x
                        tx += 3
                    }
                    y += 1
                }
                y += 1
                drawPreview(buffer, props, selected, { left, width, y, end: listBottom }, tab)
            }
        } else if (selected) {
            drawPreview(buffer, props, selected, { left, width, y, end: listBottom })
        }

        // Reply box (U4-A), drawn like the prompt box
        if (boxReply) {
            const ry = footerY - 1 - 3
            drawText(buffer, '─'.repeat(width), {
                x: left,
                y: ry,
                style: { fg: THEME.colors.border },
            })
            drawText(buffer, `${THEME.glyphs.prompt} `, {
                x: left,
                y: ry + 1,
                style: { fg: THEME.colors.brand },
            })
            const text = props.reply.text
            if (text) {
                const shown =
                    stringWidth(text) > width - 3
                        ? sliceToWidth(text.slice(-(width - 3)), width - 3)
                        : text
                drawText(buffer, shown, {
                    x: left + 2,
                    y: ry + 1,
                    style: { fg: THEME.colors.text },
                })
            } else if (selected) {
                const marked = props.marked?.size ?? 0
                const hint =
                    props.reply.purpose === 'answer'
                        ? 'Type your answer'
                        : marked > 0
                          ? `Message ${marked} session${marked === 1 ? '' : 's'}`
                          : `Reply to ${selected.title}`
                drawText(buffer, cut(hint, width - 3), {
                    x: left + 2,
                    y: ry + 1,
                    style: { fg: THEME.colors.dim },
                })
            }
            drawText(buffer, '─'.repeat(width), {
                x: left,
                y: ry + 2,
                style: { fg: THEME.colors.border },
            })
        }

        MenuFooterView.render(buffer, {
            x: props.x ?? 0,
            y: footerY,
            width: props.width,
            items: agentsFooterItems({
                mode: props.mode,
                row: selected,
                reply: props.reply,
                search: props.search,
                confirm: props.confirm,
                narrow,
                marked: props.mode === 'list' ? (props.marked?.size ?? 0) : 0,
                tab: props.tab,
                previewShown: props.previewShown,
            }),
        })
    },
}

function drawRows(
    buffer: ScreenBuffer,
    props: AgentsViewProps,
    o: { left: number; width: number; y: number; end: number; now: number; showPlace: boolean }
): void {
    const rows = props.rows
    const by = props.grouping ?? 'state'
    // window over rows + group labels
    type Item =
        | { kind: 'group'; label: string; count: number; waiting: boolean }
        | { kind: 'row'; row: AgentRow; index: number }
        | { kind: 'line'; line: FormattedLine }
        | { kind: 'reply'; text: string; hint: string }
    const items: Item[] = []
    const blank = () => {
        const last = items[items.length - 1]
        if (last && !(last.kind === 'line' && last.line.length === 0)) {
            items.push({ kind: 'line', line: [] })
        }
    }
    // O4-A: with marks, a column for ✓ between the selector and the dot
    const markCol = props.marked && props.marked.size > 0 ? 2 : 0
    const titleX = o.left + 4 + markCol
    // without the peek, the selected session's waiting prompt opens under its row
    const inlinePrompt = (row: AgentRow, index: number) =>
        index === props.selectedIndex && !props.previewShown && row.waiting && !props.confirm
            ? waitingLines(row.waiting, Math.max(10, o.left + o.width - titleX))
            : []
    let group: Extract<Item, { kind: 'group' }> | null = null
    rows.forEach((row, index) => {
        const label = agentGroupLabel(row, by)
        if (label !== group?.label) {
            // L6-B: an empty line before each group but the first
            blank()
            group = { kind: 'group', label, count: 0, waiting: false }
            items.push(group)
        }
        if (!row.more) group.count += 1
        if (row.state === 'waiting') group.waiting = true
        items.push({ kind: 'row', row, index })
        if (index !== props.selectedIndex) return
        const prompt = inlinePrompt(row, index)
        for (const line of prompt) items.push({ kind: 'line', line })
        // L7-A: the reply (or a typed answer) opens under the row, after its prompt
        if (props.reply && props.mode === 'list') {
            const marked = props.marked?.size ?? 0
            const hint =
                props.reply.purpose === 'answer'
                    ? 'Type your answer'
                    : marked > 0
                      ? `Message ${marked} session${marked === 1 ? '' : 's'}`
                      : `Reply to ${row.title}`
            items.push({ kind: 'reply', text: props.reply.text, hint })
        } else if (props.answerLine && !props.previewShown && !props.confirm) {
            // L8-A: the outcome of the selected finished session, in one line
            const width = Math.max(10, o.left + o.width - titleX)
            items.push({
                kind: 'line',
                line: [
                    {
                        text: cut(props.answerLine.text, width),
                        style: {
                            fg: props.answerLine.failed ? THEME.colors.error : THEME.colors.dim,
                        },
                    },
                ],
            })
        }
        if (prompt.length) blank()
    })
    const room = Math.max(1, o.end - o.y)
    const selectedItem = items.findIndex(
        (it) => it.kind === 'row' && it.index === props.selectedIndex
    )
    let start = Math.min(props.windowStart, Math.max(0, items.length - room))
    if (selectedItem >= 0) {
        // the selected row and its open prompt both show
        let last = selectedItem
        while (
            items[last + 1] &&
            items[last + 1]!.kind !== 'row' &&
            items[last + 1]!.kind !== 'group'
        ) {
            last += 1
        }
        if (selectedItem < start) start = Math.max(0, selectedItem - 1)
        if (last >= start + room) start = Math.min(selectedItem, last - room + 1)
    }
    const dotX = o.left + 2 + markCol
    const titleWidth = o.showPlace ? Math.min(36, Math.floor(o.width * 0.38)) - markCol : o.width
    // L2: the place column is as wide as its longest text needs, up to 40
    const placeWidth = o.showPlace
        ? Math.min(
              40,
              Math.floor(o.width * 0.4),
              Math.max(0, ...rows.map((r) => stringWidth(agentPlaceText(r, false))))
          )
        : 0

    let y = o.y
    for (let i = start; i < items.length && y < o.end; i++) {
        const it = items[i]!
        if (it.kind === 'reply') {
            drawText(buffer, `${THEME.glyphs.prompt} `, {
                x: titleX,
                y,
                style: { fg: THEME.colors.brand },
            })
            const room = Math.max(4, o.left + o.width - titleX - 2)
            if (it.text) {
                // the end of a long reply shows, where the cursor is
                const shown =
                    stringWidth(it.text) > room - 1
                        ? sliceToWidth(it.text.slice(-(room - 1)), room - 1)
                        : it.text
                const end = drawText(buffer, shown, {
                    x: titleX + 2,
                    y,
                    style: { fg: THEME.colors.text },
                }).x
                requestPanelCursor(end, y)
            } else {
                drawText(buffer, cut(it.hint, room), {
                    x: titleX + 2,
                    y,
                    style: { fg: THEME.colors.dim },
                })
                requestPanelCursor(titleX + 2, y)
            }
            y += 1
            continue
        }
        if (it.kind === 'line') {
            drawFormatted(buffer, it.line, titleX, y, o.left + o.width - titleX)
            y += 1
            continue
        }
        if (it.kind === 'group') {
            drawText(buffer, cut(it.label, o.width - 16), {
                x: o.left,
                y,
                style: { fg: THEME.colors.muted },
            })
            if (by === 'repo') {
                // O5-A: the repo's size, with a yellow dot while one of its sessions waits
                const count = `${it.count} session${it.count === 1 ? '' : 's'}`
                const cx = o.left + o.width - stringWidth(count)
                drawText(buffer, count, { x: cx, y, style: { fg: THEME.colors.dim } })
                if (it.waiting) {
                    drawText(buffer, THEME.glyphs.status, {
                        x: cx - 2,
                        y,
                        style: { fg: THEME.colors.warning },
                    })
                }
            }
            y += 1
            continue
        }
        const row = it.row
        const isSelected = it.index === props.selectedIndex
        drawText(buffer, isSelected ? `${THEME.glyphs.selector} ` : '  ', {
            x: o.left,
            y,
            style: { fg: THEME.colors.brand },
        })
        if (row.more) {
            drawText(buffer, row.title, {
                x: titleX,
                y,
                style: { fg: isSelected ? THEME.colors.brand : THEME.colors.dim },
            })
            y += 1
            continue
        }
        if (markCol && props.marked?.has(row.id)) {
            drawText(buffer, '✓', { x: o.left + 2, y, style: { fg: THEME.colors.brand } })
        }
        const dot = dotFor(row, o.now)
        if (dot.visible) {
            drawText(buffer, THEME.glyphs.status, { x: dotX, y, style: { fg: dot.color } })
        }

        // right side: meta, then the age (or the inline confirm)
        const confirming = isSelected && props.confirm
        let rightText: MetaPart[]
        if (confirming) {
            rightText = []
        } else {
            rightText = [
                ...agentRowMeta(row),
                { text: '  ', color: THEME.colors.dim },
                {
                    // L4: the session /agents was opened from
                    text: row.here ? 'here' : formatAgentAge(o.now - row.updatedAt),
                    color: THEME.colors.dim,
                },
            ]
            if (rightText[0]?.text === '  ') rightText.shift()
        }
        // the meta may use the room the repo text leaves free
        const placeText = o.showPlace ? agentPlaceText(row, false) : ''
        const placeUsed = Math.min(placeWidth, stringWidth(placeText))
        const afterTitle = titleX + titleWidth + 2 + placeUsed + 2
        const maxRight = Math.max(8, o.left + o.width - (o.showPlace ? afterTitle : o.left + 24))
        // the meta keeps the end (age) and gives up the start (activity) when tight
        let rightWidth = rightText.reduce((n, p) => n + stringWidth(p.text), 0)
        while (rightWidth > maxRight && rightText.length > 0) {
            const first = rightText[0]!
            const over = rightWidth - maxRight
            if (stringWidth(first.text) > over + 1 && first.color === THEME.colors.muted) {
                first.text = cut(first.text, stringWidth(first.text) - over)
            } else {
                rightText.shift()
            }
            rightWidth = rightText.reduce((n, p) => n + stringWidth(p.text), 0)
        }
        let rx = o.left + o.width - rightWidth
        for (const part of rightText) {
            drawText(buffer, part.text, { x: rx, y, style: { fg: part.color } })
            rx += stringWidth(part.text)
        }

        const titleRoom = o.showPlace
            ? titleWidth
            : Math.max(4, o.left + o.width - rightWidth - 2 - titleX)
        const title = cut(row.title || 'Untitled session', titleRoom)
        const titleEnd = drawText(buffer, title, {
            x: titleX,
            y,
            style: { fg: isSelected ? THEME.colors.brand : THEME.colors.text },
        }).x
        if (confirming && props.confirm) {
            drawInlineConfirm(buffer, {
                x: titleEnd,
                y,
                text: ` ${confirmText(props.confirm)}`,
                tone: 'warning',
            })
        } else if (o.showPlace) {
            const px = titleX + titleWidth + 2
            const room = Math.max(0, Math.min(placeWidth, o.left + o.width - rightWidth - 2 - px))
            // L3: "cloud" is dim like the repo and branch
            drawText(buffer, cut(placeText, room), { x: px, y, style: { fg: THEME.colors.dim } })
        }
        y += 1
    }
}

const MAX_DIFF_LINES = 400

/** O1-A: the files with their line counts, then their diffs */
export function changesLines(changes: AgentsViewProps['changes'], width: number): FormattedLine[] {
    const dim = (text: string): FormattedLine => [{ text, style: { fg: THEME.colors.dim } }]
    if (!changes || (changes.loading && changes.files.length === 0)) return [dim('Loading…')]
    if (changes.error && changes.files.length === 0) return [dim(changes.error)]
    if (changes.files.length === 0) return [dim('No changes yet.')]
    const lines: FormattedLine[] = []
    for (const f of changes.files) {
        const counts = `+${f.added} -${f.removed}`
        const label = f.status === 'deleted' ? `${f.path} (deleted)` : f.path
        lines.push([
            {
                text: cut(label, width - counts.length - 2),
                style: { fg: THEME.colors.text },
            },
            { text: ' ' },
            { text: `+${f.added}`, style: { fg: THEME.colors.success } },
            { text: ' ' },
            { text: `-${f.removed}`, style: { fg: THEME.colors.error } },
        ])
    }
    for (const f of changes.files) {
        if (!f.diff) continue
        lines.push([])
        for (const raw of f.diff.split('\n')) {
            if (lines.length > MAX_DIFF_LINES) break
            if (/^(index |--- |\+\+\+ |new file mode|deleted file mode)/.test(raw)) continue
            if (raw.startsWith('diff --git')) {
                lines.push([{ text: cut(f.path, width), style: { fg: THEME.colors.muted } }])
                continue
            }
            const color = raw.startsWith('+')
                ? THEME.colors.success
                : raw.startsWith('-')
                  ? THEME.colors.error
                  : raw.startsWith('@@')
                    ? THEME.colors.dim
                    : THEME.colors.muted
            lines.push([{ text: cut(raw.replace(/\t/g, '    '), width), style: { fg: color } }])
        }
    }
    return lines
}

/** O1-A: the PR tab */
export function prLines(row: AgentRow, width: number): FormattedLine[] {
    if (!row.pr) return []
    const lines: FormattedLine[] = []
    const number = prPart({ ...row, prState: row.prState === 'merged' ? 'open' : row.prState })
    lines.push([
        { text: `#${row.pr}`, style: { fg: number.color } },
        { text: ' ' },
        {
            text: cut(row.prTitle || row.title, width - String(row.pr).length - 2),
            style: { fg: THEME.colors.text },
        },
    ])
    const facts: FormattedLine = []
    const add = (text: string, fg: string) => {
        if (facts.length) facts.push({ text: ' · ', style: { fg: THEME.colors.dim } })
        facts.push({ text, style: { fg } })
    }
    if (row.prState) {
        const word = row.prState[0]!.toUpperCase() + row.prState.slice(1)
        add(word, row.prState === 'open' ? THEME.colors.success : THEME.colors.muted)
    }
    if (row.branch) add(row.branch, THEME.colors.muted)
    if (row.added || row.removed) {
        if (facts.length) facts.push({ text: ' · ', style: { fg: THEME.colors.dim } })
        facts.push({ text: `+${row.added ?? 0}`, style: { fg: THEME.colors.success } })
        facts.push({ text: ' ' })
        facts.push({ text: `-${row.removed ?? 0}`, style: { fg: THEME.colors.error } })
    }
    if (facts.length) lines.push(facts)
    if (row.prUrl) lines.push([{ text: cut(row.prUrl, width), style: { fg: THEME.colors.dim } }])
    return lines
}

function drawPreview(
    buffer: ScreenBuffer,
    props: AgentsViewProps,
    row: AgentRow,
    o: { left: number; width: number; y: number; end: number },
    tab: AgentsTab = 'chat'
): void {
    // the prompt the session waits on stays under every tab, so you can review, then answer
    const tail = row.waiting ? waitingLines(row.waiting, o.width) : []
    const room = Math.max(0, o.end - o.y)
    const promptRows = tail.length ? Math.min(tail.length + 1, room) : 0
    const bodyRows = Math.max(0, room - promptRows)

    let lines: FormattedLine[]
    let visible: FormattedLine[]
    if (tab === 'changes') {
        lines = changesLines(props.changes, o.width)
        visible = lines.slice(0, bodyRows)
    } else if (tab === 'pr') {
        lines = prLines(row, o.width)
        visible = lines.slice(0, bodyRows)
    } else {
        lines = props.previewLines
        if (props.previewError) {
            lines = [[{ text: props.previewError, style: { fg: THEME.colors.dim } }]]
        } else if (lines.length === 0 && props.previewLoading) {
            lines = [[{ text: 'Loading…', style: { fg: THEME.colors.dim } }]]
        }
        // follow the bottom: the newest lines that fit
        visible = lines.slice(Math.max(0, lines.length - bodyRows))
    }
    let y = o.y
    for (const line of visible) {
        drawFormatted(buffer, line, o.left, y, o.width)
        y += 1
    }
    if (tail.length) {
        y = o.end - promptRows + 1
        for (const line of tail) {
            if (y >= o.end) break
            drawFormatted(buffer, line, o.left, y, o.width)
            y += 1
        }
    }
}

function drawFormatted(
    buffer: ScreenBuffer,
    line: FormattedLine,
    x: number,
    y: number,
    width: number
): void {
    let cx = x
    for (const seg of line) {
        if (cx >= x + width) break
        const text = sliceToWidth(seg.text, Math.max(0, x + width - cx))
        if (text) cx = buffer.write(cx, y, text, seg.style).x
    }
}
