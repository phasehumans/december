import { THEME } from '../../theme'
import { toRelativePath } from '../../utils/terminal-link'
import { newestSentence } from '../../utils/thought'
import {
    agentRole,
    classifyTool,
    cleanCommandText,
    exploreTarget,
    middleEllipsis,
    parseToolInput,
    toolCommandText,
    toolFilePath,
    webQuery,
} from '../../utils/tool-kind'
import { sanitizeText, sliceToWidth, stringWidth } from '../cell'
import { settle, shimmer } from '../motion'

import { isTurnStart } from './message-line-cache'

import type { FormattedLine } from './markdown'
import type { MessageItem } from './message-list-view'

export type ActivityPhase =
    | 'thinking'
    | 'writing'
    | 'exploring'
    | 'editing'
    /** the model writes the input of a tool call: a file, an edit, a command */
    | 'drafting'
    | 'running'
    | 'searching web'
    | 'delegating'
    | 'compacting'
    | 'retrying'
    | 'waiting'

export interface RetryInfo {
    reason: string
    attempt: number
    max?: number
    /** Epoch ms of the next attempt, when the status gave a delay */
    nextAt?: number
    /** the connection failed: `reason` is the sentence of the line */
    network?: 'offline' | 'unreachable'
}

/** The tool call the model writes now (W1-A): nothing else shows on screen while it does */
export interface ToolInputProgress {
    name: string
    /** The file the input names, once it is written */
    target?: string
    /** Lines of the file so far, for a tool that writes a whole file (M2-A) */
    lines?: number
}

export interface ActivityInput {
    messages: MessageItem[]
    isStreaming: boolean
    statusMessage?: string
    statusSetAt?: number
    /** An approval, plan or question prompt is open and the turn waits for the user */
    waitingForUser: boolean
    now: number
    turnStartedAt: number
    /** Time spent waiting for the user in this turn, not counted as December's time */
    pausedMs: number
    pauseStartedAt?: number
    /** Last time a token, chunk or tool update arrived */
    lastActivityAt: number
    /** First token of this turn, 0 when none has arrived */
    firstTokenAt: number
    /** No token has arrived yet in this session */
    isColdStart: boolean
    toolInput?: ToolInputProgress
    queued?: string[]
    /** Prompts steered into this turn, waiting for the next agent step (#621) */
    steered?: string[]
    /** A steered prompt that just joined the turn, for its last frames above the box (M4-A) */
    steerAdded?: string
    /** #622: the key that sends the steered prompts now, named in their hint */
    sendNowKey?: string
    /** Context size, named in the compacting sentence (L13) */
    contextTokens?: number
    /** Retry from the agent's typed AgentRetry event (F1); the status text is the fallback */
    retry?: RetryInfo
    /** Checklist from an approved /plan, shown until the agent sends update_plan (F2) */
    seededPlan?: PlanItem[]
    /** The thoughts show in the chat or nowhere, so the loader only says "Thinking" (V1-A) */
    hideThought?: boolean
    reduceMotion?: boolean
    /** CJK locales draw some glyphs 2 cells wide, so the glyph set changes */
    wideAmbiguous?: boolean
}

/** Breathing ✱ (L1-A) */
const STAR_FRAMES = ['·', '∙', '∗', '✱', '✲', '✱', '∗', '∙']
/** `· ∙ ∗` are ambiguous width in Unicode; CJK terminals draw them 2 cells wide (L1.3) */
const STAR_FRAMES_NARROW = ['.', '*', '✱', '✲', '✱', '*']

/** A provider that sends nothing for this long is named as quiet (W2-A) */
const QUIET_MS = 45_000
const LONG_PHASE_MS = 120_000
const DETAIL_REFRESH_MS = 12_000
/** A thought sentence stays at least this long, so it can be read */
const THOUGHT_HOLD_MS = 2_500
/** A thought that did not grow for this long has a complete last sentence */
const THOUGHT_SETTLED_MS = 400
/** "Thinking" with no thought to show gets its time after this long (T2-A) */
const THINKING_TIME_MS = 10_000

/** W1-D: a plain sentence for the phase */
export function activitySentence(phase: ActivityPhase, detail?: string): string {
    switch (phase) {
        case 'thinking':
            // L21-B: a topic that starts with a verb is the sentence itself
            if (detail && GERUND_WORDS.has(detail.split(' ')[0]!.toLowerCase())) {
                return detail.charAt(0).toUpperCase() + detail.slice(1)
            }
            return detail ? `Thinking about ${detail}` : 'Thinking'
        case 'writing':
            return 'Writing the reply'
        case 'exploring':
            return detail ? `Looking through ${detail}` : 'Looking through the code'
        case 'editing':
            return detail ? `Editing ${detail}` : 'Editing files'
        case 'drafting':
            return detail || 'Writing a tool call'
        case 'running':
            return detail ? `Running ${detail}` : 'Running a command'
        case 'searching web':
            return detail ? `Searching the web for ${detail}` : 'Searching the web'
        case 'delegating':
            return detail ? `Working with ${detail}` : 'Working with agents'
        case 'compacting':
            return `Compacting ${detail || 'the conversation'}`
        case 'retrying':
            return 'Retrying the request'
        case 'waiting':
            return 'Waiting for you'
    }
}

/** Reads the agent's retry status text, e.g. "Opus rate limit hit. Retrying in 4s... (attempt 2/5)" */
export function parseRetryStatus(
    message: string | undefined,
    setAt = Date.now()
): RetryInfo | null {
    if (!message) return null
    const hit = message.match(
        /^(.+?) (high demand|rate limit) hit\. Retrying in (\d+)s.*\(attempt (\d+)\/(\d+)\)/i
    )
    if (hit) {
        return {
            reason: `${hit[1]} ${hit[2]}`,
            attempt: Number(hit[4]),
            max: Number(hit[5]),
            nextAt: setAt + Number(hit[3]) * 1000,
        }
    }
    const drop = message.match(
        /^(.+?) connection timed out or closed early\. Retrying.*\(attempt (\d+)\/(\d+)\)/i
    )
    if (drop) {
        return {
            reason: `${drop[1]} connection dropped`,
            attempt: Number(drop[2]),
            max: Number(drop[3]),
        }
    }
    const connect = message.match(/^Connecting to (.+?)\.\.\. \(attempt (\d+)\)/i)
    if (connect && Number(connect[2]) > 1) {
        return { reason: `connecting to ${connect[1]}`, attempt: Number(connect[2]) }
    }
    return null
}

function currentTurn(messages: MessageItem[]): MessageItem[] {
    let start = messages.length
    while (start > 0 && !isTurnStart(messages[start - 1])) start--
    return messages.slice(start)
}

function shortTarget(text: string, max = 40): string {
    return middleEllipsis(text, max)
}

const GERUNDS: Record<string, string> = {
    check: 'checking',
    look: 'looking',
    find: 'finding',
    read: 'reading',
    update: 'updating',
    add: 'adding',
    fix: 'fixing',
    make: 'making',
    see: 'seeing',
    verify: 'verifying',
    understand: 'understanding',
    figure: 'figuring',
    determine: 'determining',
    consider: 'considering',
    write: 'writing',
    review: 'reviewing',
    investigate: 'investigating',
    examine: 'examining',
    analyze: 'analyzing',
    explore: 'exploring',
    search: 'searching',
    open: 'opening',
    run: 'running',
    test: 'testing',
    move: 'moving',
    change: 'changing',
    create: 'creating',
    remove: 'removing',
    use: 'using',
    plan: 'planning',
    compare: 'comparing',
    confirm: 'confirming',
    trace: 'tracing',
    inspect: 'inspecting',
    debug: 'debugging',
    implement: 'implementing',
    refactor: 'refactoring',
    identify: 'identifying',
    locate: 'locating',
    evaluate: 'evaluating',
    design: 'designing',
    map: 'mapping',
    outline: 'outlining',
    assess: 'assessing',
    draft: 'drafting',
}
const GERUND_WORDS = new Set(Object.values(GERUNDS))

/**
 * Topic for line 1 (L21): the newest bold header of the thought, with a leading verb turned
 * into its -ing form. No header gives no topic: a raw sentence does not make a good topic.
 */
export function thoughtTopic(content: string): string {
    const headers = [...content.matchAll(/\*\*([^*\n]{3,60})\*\*/g)].map((m) =>
        m[1]!.trim().replace(/[.:]+$/, '')
    )
    let topic = headers.length > 0 ? headers[headers.length - 1]! : ''
    if (!topic) return ''
    const [first, ...rest] = topic.split(' ')
    const gerund = GERUNDS[first!.toLowerCase()]
    if (gerund) topic = [gerund, ...rest].join(' ')
    // Keep acronyms and names ("TTL", "API") as written; lowercase an ordinary first word
    if (!/^[A-Z0-9]{2,}/.test(topic)) topic = topic.charAt(0).toLowerCase() + topic.slice(1)
    return topic.length > 48 ? `${topic.slice(0, 47)}…` : topic
}

/** The phase and its detail from the live messages of the current turn */
export function detectPhase(
    input: ActivityInput
): { phase: ActivityPhase; detail?: string; retry?: RetryInfo } | null {
    if (!input.isStreaming && !input.waitingForUser) return null
    if (input.waitingForUser) return { phase: 'waiting' }

    const retry = input.retry ?? parseRetryStatus(input.statusMessage, input.statusSetAt)
    if (retry) return { phase: 'retrying', detail: retry.reason, retry }
    if (input.statusMessage && /compact/i.test(input.statusMessage)) {
        const tokens = input.contextTokens
        return {
            phase: 'compacting',
            detail: tokens ? `${formatTokenCount(tokens)} tokens` : undefined,
        }
    }

    const turn = currentTurn(input.messages)
    const running = turn.filter((m) => m.toolCall?.status === 'running')
    if (running.length > 0) {
        const byKind = (kind: string) =>
            running.filter((m) => classifyTool(m.toolCall?.name, m.toolCall?.command) === kind)
        const agents = byKind('agent')
        if (agents.length > 0) {
            if (agents.length > 1) return { phase: 'delegating', detail: `${agents.length} agents` }
            const tc = agents[0]!.toolCall!
            return { phase: 'delegating', detail: agentRole(parseToolInput(tc.input), tc.command) }
        }
        const commands = byKind('command')
        if (commands.length > 0) {
            const tc = commands[commands.length - 1]!.toolCall!
            return {
                phase: 'running',
                detail:
                    shortTarget(
                        cleanCommandText(toolCommandText(parseToolInput(tc.input), tc.command))
                    ) || undefined,
            }
        }
        const edits = [...byKind('edit'), ...byKind('write')]
        if (edits.length > 0) {
            const tc = edits[edits.length - 1]!.toolCall!
            const path = toolFilePath(parseToolInput(tc.input), tc.command)
            return { phase: 'editing', detail: path ? shortTarget(path) : undefined }
        }
        const web = [...byKind('web'), ...byKind('fetch')]
        if (web.length > 0) {
            const tc = web[web.length - 1]!.toolCall!
            const q = webQuery(parseToolInput(tc.input), tc.command)
            return { phase: 'searching web', detail: q ? shortTarget(q) : undefined }
        }
        const explore = byKind('explore')
        if (explore.length > 0) {
            const tc = explore[explore.length - 1]!.toolCall!
            const target = exploreTarget(tc.name, parseToolInput(tc.input), tc.command)
            return { phase: 'exploring', detail: target ? shortTarget(target) : undefined }
        }
        const tc = running[running.length - 1]!.toolCall!
        return { phase: 'running', detail: tc.name || undefined }
    }

    if (input.toolInput) {
        const { name, target } = input.toolInput
        const kind = classifyTool(name)
        const path = target ? shortTarget(toRelativePath(target)) : ''
        if (kind === 'write')
            return { phase: 'drafting', detail: path ? `Writing ${path}` : 'Writing a file' }
        if (kind === 'edit')
            return { phase: 'drafting', detail: path ? `Editing ${path}` : 'Writing an edit' }
        if (kind === 'command') return { phase: 'drafting', detail: 'Writing a command' }
    }

    const last = turn[turn.length - 1]
    if (last?.role === 'thinking' && last.isStreaming) {
        return {
            phase: 'thinking',
            detail: thoughtTopic(last.content || '') || undefined,
        }
    }
    if (last?.role === 'assistant' && last.isStreaming && last.content) return { phase: 'writing' }
    return { phase: 'thinking' }
}

/** The newest line a running command printed (TX8) */
export function newestOutput(messages: MessageItem[]): string {
    for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i]!
        if (isTurnStart(m)) break
        const tc = m.toolCall
        if (tc?.status !== 'running' || classifyTool(tc.name, tc.command) !== 'command') continue
        // The end is enough, and long output is read on each frame
        const lines = (tc.output || '').slice(-4000).split(/[\r\n]+/)
        for (let k = lines.length - 1; k >= 0; k--) {
            const line = sanitizeText(lines[k]!).trim()
            if (line) return line
        }
        return ''
    }
    return ''
}

/** "step 2 of 4" of the plan (M3-A) */
function planStep(items: PlanItem[]): string {
    if (items.length < 2) return ''
    const current = items.findIndex((item) => item.status === 'in_progress')
    const at = current >= 0 ? current : items.findIndex((item) => item.status !== 'done')
    return at < 0 ? '' : `step ${at + 1} of ${items.length}`
}

function formatTokenCount(n: number): string {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
    if (n >= 1_000) return `${Math.round(n / 1_000)}k`
    return String(n)
}

export function formatElapsed(ms: number): string {
    const s = Math.max(0, Math.floor(ms / 1000))
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

export interface PlanItem {
    text: string
    status: 'pending' | 'in_progress' | 'done'
}

/** Checklist items from a plan's numbered steps; the first step is current (F2) */
export function planStepsFromText(planText: string): PlanItem[] {
    const steps = [...planText.matchAll(/^\s*\d+[.)]\s+(.+)$/gm)]
        .map((m) => m[1]!.replace(/\*\*|`/g, '').trim())
        .filter(Boolean)
    return steps.map((text, i) => ({
        text: text.length > 72 ? `${text.slice(0, 71)}…` : text,
        status: i === 0 ? 'in_progress' : 'pending',
    }))
}

/** The latest update_plan call of the current turn (L19) */
export function currentPlan(messages: MessageItem[]): PlanItem[] {
    const turn = currentTurn(messages)
    for (let i = turn.length - 1; i >= 0; i--) {
        const tc = turn[i]?.toolCall
        if (tc && classifyTool(tc.name, tc.command) === 'plan') {
            const input = parseToolInput(tc.input)
            const items = Array.isArray(input.items)
                ? input.items
                : Array.isArray(input.plan)
                  ? input.plan
                  : []
            return items
                .filter((item: any) => item && typeof item.text === 'string')
                .map((item: any) => ({
                    text: item.text,
                    status:
                        item.status === 'done' || item.status === 'completed'
                            ? 'done'
                            : item.status === 'in_progress'
                              ? 'in_progress'
                              : 'pending',
                }))
        }
    }
    return []
}

/** The mark of the plan step in progress: half of the ○ that waits and the ✓ that is done */
const PLAN_CURRENT_GLYPH = '◐'

function planLines(
    items: PlanItem[],
    width: number,
    /** When each step was ticked, by its text, and the clock: a new tick settles to grey (S5) */
    motion?: { doneAt: ReadonlyMap<string, number>; now: number }
): FormattedLine[] {
    if (items.length === 0) return []
    const MAX_ROWS = 5
    const lines: FormattedLine[] = []
    let visible = items
    let hidden = 0
    if (items.length > MAX_ROWS) {
        const done = items.filter((i) => i.status === 'done')
        const rest = items.filter((i) => i.status !== 'done')
        if (done.length > 0) {
            lines.push([{ text: `    ✓ ${done.length} done`, style: { fg: THEME.colors.dim } }])
        }
        const budget = MAX_ROWS - lines.length
        // Keep the 5-row limit: when steps do not fit, the last row says how many are hidden
        visible = rest.length > budget ? rest.slice(0, budget - 1) : rest
        hidden = rest.length - visible.length
    }
    const max = Math.max(10, width - 8)
    for (const item of visible) {
        const text = item.text.length > max ? `${item.text.slice(0, max - 1)}…` : item.text
        if (item.status === 'done') {
            const fg = motion
                ? settle(
                      motion.doneAt.get(item.text),
                      motion.now,
                      [THEME.colors.text, THEME.colors.muted],
                      THEME.colors.dim
                  )
                : THEME.colors.dim
            lines.push([{ text: `    ✓ ${text}`, style: { fg } }])
        } else if (item.status === 'in_progress') {
            lines.push([
                // C8-A: the step in progress is marked in text color, not brand blue
                { text: `    ${PLAN_CURRENT_GLYPH} `, style: { fg: THEME.colors.text } },
                { text, style: { fg: THEME.colors.text } },
            ])
        } else {
            lines.push([{ text: `    ○ ${text}`, style: { fg: THEME.colors.dim } }])
        }
    }
    if (hidden > 0) {
        lines.push([{ text: `    ○ … ${hidden} more`, style: { fg: THEME.colors.dim } }])
    }
    return lines
}

/**
 * Keeps the phase start and the detail latch between frames, so the sentence only
 * changes on a phase change or every 12s (W2-C).
 */
export class ActivityTracker {
    private phase: ActivityPhase | null = null
    private phaseSince = 0
    private detail: string | undefined
    private detailSince = 0
    /** The sentence on screen and when it came, so its shimmer starts at the first letter (S3) */
    private sentence = ''
    private sentenceSince = 0
    /** The thought sentence in the loader and when it came (L1-B) */
    private thought = ''
    private thoughtSince = 0
    /** The live thought as last read, so its text is only split when it changes */
    private thoughtSeen: {
        message: MessageItem
        length: number
        at: number
        settled: boolean
    } | null = null
    private newestThought = ''
    /** Plan steps seen as not done, and when each one was ticked after that (S5) */
    private planOpen = new Set<string>()
    private planDoneAt = new Map<string, number>()

    reset(): void {
        this.sentence = ''
        this.sentenceSince = 0
        this.planOpen.clear()
        this.planDoneAt.clear()
        this.phase = null
        this.phaseSince = 0
        this.detail = undefined
        this.detailSince = 0
        this.clearThought()
    }

    private clearThought(): void {
        this.thought = ''
        this.thoughtSince = 0
        this.thoughtSeen = null
        this.newestThought = ''
    }

    /** Every line of the activity block: the activity line, the plan, queued messages */
    getLines(input: ActivityInput, width: number): FormattedLine[] {
        const { turn, queued } = this.getBlock(input, width)
        return [...turn, ...queued]
    }

    /**
     * The activity block split by where it is drawn (L20): `turn` is the activity line and
     * the plan, drawn at the end of the chat; `queued` stays above the prompt box.
     */
    getBlock(
        input: ActivityInput,
        width: number
    ): { turn: FormattedLine[]; queued: FormattedLine[] } {
        const detected = detectPhase(input)
        if (!detected) {
            this.reset()
            return { turn: [], queued: [] }
        }
        const { now } = input
        if (detected.phase !== this.phase) {
            this.phase = detected.phase
            this.phaseSince = now
            this.detail = detected.detail
            this.detailSince = now
        } else if (
            detected.detail !== this.detail &&
            (detected.phase === 'drafting' || now - this.detailSince >= DETAIL_REFRESH_MS)
        ) {
            this.detail = detected.detail
            this.detailSince = now
        } else if (!this.detail && detected.detail) {
            this.detail = detected.detail
            this.detailSince = now
        }

        this.updateThought(input, detected.phase)

        const plan = currentPlan(input.messages)
        const items = plan.length > 0 ? plan : (input.seededPlan ?? [])
        const lines: FormattedLine[] = [
            this.activityLine(input, detected.phase, detected.retry, width, items),
        ]
        for (const item of items) {
            if (item.status !== 'done') {
                this.planOpen.add(item.text)
                this.planDoneAt.delete(item.text)
            } else if (this.planOpen.delete(item.text)) {
                this.planDoneAt.set(item.text, now)
            }
        }
        lines.push(...planLines(items, width, { doneAt: this.planDoneAt, now }))
        const queuedLines: FormattedLine[] = []
        const max = Math.max(10, width - 8)
        const promptLine = (text: string): FormattedLine => {
            const flat = text.replace(/\s+/g, ' ').trim()
            return [
                {
                    text: `    ${THEME.glyphs.prompt} ${flat.length > max ? `${flat.slice(0, max - 1)}…` : flat}`,
                    style: { fg: THEME.colors.dim },
                },
            ]
        }
        const steered = (input.steered ?? []).filter(Boolean)
        if (steered.length > 0) {
            for (const text of steered.slice(0, 2)) queuedLines.push(promptLine(text))
            queuedLines.push([
                {
                    text: `      adds to this turn at the next step${input.sendNowKey ? ` · ${input.sendNowKey} to send now` : ''}`,
                    style: { fg: THEME.colors.dim },
                },
            ])
        }
        if (input.steerAdded) {
            queuedLines.push(promptLine(input.steerAdded))
            queuedLines.push([{ text: '      added', style: { fg: THEME.colors.text } }])
        }
        const queued = (input.queued ?? []).filter(Boolean)
        if (queued.length > 0) {
            for (const text of queued.slice(0, 2)) queuedLines.push(promptLine(text))
            queuedLines.push([
                {
                    text: '      queued · sends when this turn ends · ↑ to edit',
                    style: { fg: THEME.colors.dim },
                },
            ])
        }
        return { turn: lines, queued: queuedLines }
    }

    /**
     * The sentence the loader shows of the live thought. It is always complete (C1), it goes
     * when a step starts (K1-B), and the next one takes its place at once (M1-B).
     */
    private updateThought(input: ActivityInput, phase: ActivityPhase): void {
        const { now } = input
        const last = input.messages[input.messages.length - 1]
        if (phase !== 'thinking' || input.hideThought || last?.role !== 'thinking') {
            this.clearThought()
            return
        }
        const content = last.content || last.text || ''
        let seen = this.thoughtSeen
        if (!seen || seen.message !== last || seen.length !== content.length) {
            seen = { message: last, length: content.length, at: now, settled: false }
            this.thoughtSeen = seen
            this.newestThought = newestSentence(content)
        } else if (!seen.settled && now - seen.at >= THOUGHT_SETTLED_MS) {
            seen.settled = true
            this.newestThought = newestSentence(content, true)
        }
        if (!this.newestThought || this.newestThought === this.thought) return
        if (this.thought && now - this.thoughtSince < THOUGHT_HOLD_MS) return
        this.thought = this.newestThought
        this.thoughtSince = now
    }

    private activityLine(
        input: ActivityInput,
        phase: ActivityPhase,
        retry: RetryInfo | undefined,
        width: number,
        plan: PlanItem[]
    ): FormattedLine {
        const { now } = input
        const pausedNow = input.pauseStartedAt ? now - input.pauseStartedAt : 0
        const activeMs = Math.max(0, now - input.turnStartedAt - input.pausedMs - pausedNow)

        if (phase === 'waiting') {
            return [
                { text: '✱ ', style: { fg: THEME.colors.warning } },
                { text: 'Waiting for you', style: { fg: THEME.colors.text } },
                ...(activeMs >= 3000
                    ? [
                          {
                              text: `  paused at ${formatElapsed(activeMs)}`,
                              style: { fg: THEME.colors.dim },
                          },
                      ]
                    : []),
            ]
        }

        const noTokenYet = input.firstTokenAt === 0
        const quietMs = now - Math.max(input.lastActivityAt, input.turnStartedAt)
        const quiet = (phase === 'thinking' || phase === 'writing') && quietMs >= QUIET_MS
        const warn = phase === 'retrying'

        const frames = input.wideAmbiguous ? STAR_FRAMES_NARROW : STAR_FRAMES
        const glyph = input.reduceMotion ? '✱' : frames[Math.floor(now / 130) % frames.length]!

        let sentence = activitySentence(
            phase,
            phase === 'retrying' || phase === 'thinking' ? undefined : this.detail
        )
        if (phase === 'thinking' && noTokenYet && input.isColdStart && !quiet)
            sentence = 'Warming up'
        // L1-B: the thought is the sentence, cut at the edge (C2-B), with nothing beside it (T1).
        // A quiet provider goes first: then the thought is old
        const thought = quiet ? '' : this.thought
        if (thought) {
            const room = Math.max(10, width) - 3
            sentence = stringWidth(thought) > room ? sliceToWidth(thought, room) : thought
        }
        // a lost connection says so while it waits. The try itself does not know yet
        const networkRetry = phase === 'retrying' && retry?.network ? retry : undefined
        const trying = (networkRetry?.nextAt ?? 0) <= now
        if (networkRetry) sentence = trying ? 'Trying again' : networkRetry.reason

        const meta: string[] = []
        // L11: a retry names its reason after the sentence, then the countdown and attempt
        const detailText =
            phase === 'retrying' && retry && !networkRetry ? ` · ${retry.reason}` : ''
        const showTime =
            phase === 'thinking'
                ? quiet || now - this.phaseSince >= THINKING_TIME_MS
                : activeMs >= 3000 && phase !== 'retrying'
        if (showTime) meta.push(formatElapsed(activeMs))
        if (phase === 'retrying' && retry) {
            if (retry.nextAt !== undefined && !(networkRetry && trying)) {
                meta.push(`next try in ${Math.max(0, Math.ceil((retry.nextAt - now) / 1000))}s`)
            }
            meta.push(
                retry.max ? `attempt ${retry.attempt} of ${retry.max}` : `attempt ${retry.attempt}`
            )
            if (networkRetry) meta.push('esc to stop')
        } else if (quiet) {
            meta.push(`no reply for ${formatElapsed(quietMs)}`)
        } else if (now - this.phaseSince >= LONG_PHASE_MS) {
            meta.push('still on it')
        }
        if (phase === 'drafting' && input.toolInput?.lines) {
            const n = input.toolInput.lines
            meta.push(`${n} ${n === 1 ? 'line' : 'lines'}`)
        }
        const step = phase === 'retrying' ? '' : planStep(plan)
        if (step) meta.push(step)
        const output = phase === 'running' ? newestOutput(input.messages) : ''

        // Narrow terminals (S24): shorten the sentence, then drop the time
        const available = Math.max(10, width)
        const glyphWidth = 2
        const fits = (s: string, m: string) =>
            glyphWidth + s.length + 1 + detailText.length + (m ? 2 + m.length : 0) <= available
        let metaText = thought ? '' : meta.join(' · ')
        if (!thought && !fits(sentence, metaText)) {
            const room =
                available -
                glyphWidth -
                1 -
                detailText.length -
                (metaText ? 2 + metaText.length : 0)
            if (room >= 12) {
                sentence = `${sentence.slice(0, room - 1)}…`
            } else {
                metaText = ''
                const room2 = available - glyphWidth - 1 - detailText.length
                if (sentence.length > room2) {
                    sentence = `${sentence.slice(0, Math.max(4, room2 - 1))}…`
                }
            }
        }

        // The newest output takes the room that is left (TX8)
        if (output) {
            const used =
                glyphWidth + stringWidth(sentence) + 1 + (metaText ? stringWidth(metaText) + 2 : 0)
            const room = available - used - (metaText ? 3 : 2)
            if (room >= 8) {
                const shown =
                    stringWidth(output) > room ? `${sliceToWidth(output, room - 1)}…` : output
                metaText = metaText ? `${metaText} · ${shown}` : shown
            }
        }

        const base = warn ? THEME.colors.warning : THEME.colors.muted
        if (sentence !== this.sentence) {
            this.sentence = sentence
            this.sentenceSince = now
        }
        return [
            { text: `${glyph} `, style: { fg: warn ? THEME.colors.warning : THEME.colors.brand } },
            ...shimmer(
                /[?!]$/.test(sentence) ? sentence : `${sentence}…`,
                now - this.sentenceSince,
                base,
                input.reduceMotion
            ),
            ...(detailText ? [{ text: detailText, style: { fg: THEME.colors.dim } }] : []),
            ...(metaText ? [{ text: `  ${metaText}`, style: { fg: THEME.colors.dim } }] : []),
        ]
    }
}

/**
 * U1-A: the activity sentence for a session seen from outside (/agents), from its chat
 * alone: "Running bun test", "Editing app.ts". undefined when no turn runs.
 */
export function describeActivity(
    messages: MessageItem[],
    isStreaming: boolean
): string | undefined {
    const now = Date.now()
    const phase = detectPhase({
        messages,
        isStreaming,
        waitingForUser: false,
        now,
        turnStartedAt: now,
        pausedMs: 0,
        lastActivityAt: now,
        firstTokenAt: now,
        isColdStart: false,
    })
    return phase ? activitySentence(phase.phase, phase.detail) : undefined
}
