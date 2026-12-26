import type { MessageBlock } from '@/features/chat/types'

import {
    agentRole,
    classifyTool,
    commandTextOf,
    exploreTarget,
    parseToolInput,
    toolFilePath,
    webQuery,
} from '@/features/chat/lib/toolSteps'
import { parseInlineThoughtBlocks } from '@/features/chat/utils/thoughtParser'

/**
 * The live line at the end of the chat while December works: what it does now, how long the
 * turn runs, and the slow states (no first token, a stall, a retry, a question, compaction).
 * The same rules and words as the CLI's activity line
 * (packages/tui/src/renderer/views/activity-line-view.ts and utils/thought.ts), ported here.
 */

type ActivityPhase =
    | 'starting'
    | 'thinking'
    | 'writing'
    | 'exploring'
    | 'editing'
    | 'running'
    | 'searching web'
    | 'delegating'
    | 'compacting'
    | 'retrying'
    | 'waiting'
    | 'working'

interface RetryInfo {
    reason: string
    attempt: number
    max?: number
    /** epoch ms of the next attempt, when the status gave a delay */
    nextAt?: number
}

/** the breathing star of the CLI */
export const STAR_FRAMES = ['·', '∙', '∗', '✱', '✲', '✱', '∗', '∙']
export const STAR_FRAME_MS = 130
export const STAR_STALLED_FRAME_MS = 300

const STALL_MS = 20_000
const PROVIDER_WAIT_MS = 8_000
const LONG_PHASE_MS = 120_000
const DETAIL_REFRESH_MS = 12_000
/** the thinking topic and the live thought change at most this often */
const THOUGHT_DWELL_MS = 2_500
const SHOW_TIME_AFTER_MS = 3_000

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

/** a plain sentence for the phase */
export const activitySentence = (
    phase: ActivityPhase,
    detail?: string,
    stalled = false
): string => {
    if (stalled) return 'Still waiting on the provider'
    switch (phase) {
        case 'starting':
            return detail || 'Starting computer'
        case 'thinking':
            // a topic that starts with a verb is the sentence itself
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
        case 'running':
            return detail ? `Running ${detail}` : 'Running a command'
        case 'searching web':
            return detail ? `Searching the web for ${detail}` : 'Searching the web'
        case 'delegating':
            return detail ? `Working with ${detail}` : 'Working with agents'
        case 'compacting':
            return 'Compacting the conversation'
        case 'retrying':
            return 'Retrying the request'
        case 'waiting':
            return 'Waiting for you'
        case 'working':
            return 'Working'
    }
}

/** reads the agent's retry status, e.g. "Opus rate limit hit. Retrying in 4s... (attempt 2/5)" */
export const parseRetryStatus = (
    message: string | undefined,
    setAt = Date.now()
): RetryInfo | null => {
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

/**
 * The topic of a thought: its newest bold header, with a leading verb turned into its -ing
 * form. No header gives no topic: a raw sentence does not make a good topic.
 */
export const thoughtTopic = (content: string): string => {
    const headers = [...content.matchAll(/\*\*([^*\n]{3,60})\*\*/g)].map((m) =>
        m[1]!.trim().replace(/[.:]+$/, '')
    )
    let topic = headers.length > 0 ? headers[headers.length - 1]! : ''
    if (!topic) return ''
    const [first, ...rest] = topic.split(' ')
    const gerund = GERUNDS[first!.toLowerCase()]
    if (gerund) topic = [gerund, ...rest].join(' ')
    // acronyms and names ("TTL", "API") stay as written; an ordinary first word is lowercased
    if (!/^[A-Z0-9]{2,}/.test(topic)) topic = topic.charAt(0).toLowerCase() + topic.slice(1)
    return topic.length > 48 ? `${topic.slice(0, 47)}…` : topic
}

/** a thought without markdown labels, list markers and bold marks, one line per line */
const formatThought = (raw: string): string => {
    if (!raw) return ''
    const cleaned: string[] = []
    for (const line of raw.split(/\r?\n/)) {
        let text = line.trim()
        if (!text) continue
        text = text
            .replace(/^[*•-]*\s*\*\*([^*]+)\*\*:?\s*/i, '')
            .replace(/^#{1,4}\s*([^:\n]+):?\s*/i, '')
            .replace(
                /^[*•-]*\s*(?:goal understanding|analysis|next steps|approach|plan|execution plan|thoughts?|reasoning):\s*/i,
                ''
            )
        if (!text) continue
        text = text.replace(/^[*•-]+\s*/, '').replace(/^\d+[.)]\s*/, '')
        text = text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '$1')
        text = text.trim()
        if (text) cleaned.push(text)
    }
    return cleaned.join('\n')
}

/**
 * The latest sentence of a live thought, as the model wrote it: the last complete sentence
 * (a line break also ends one); until one is complete, the partial one.
 */
export const latestThoughtSentence = (raw: string): string => {
    const lines = formatThought(raw || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
    const pieces: { text: string; complete: boolean }[] = []
    lines.forEach((line, i) => {
        const parts: string[] = line.match(/[^.!?]+(?:[.!?]+|$)/g) ?? []
        parts.forEach((part, j) => {
            const text = part.trim()
            if (!text) return
            const lastOfThought = i === lines.length - 1 && j === parts.length - 1
            pieces.push({ text, complete: /[.!?]$/.test(text) || !lastOfThought })
        })
    })
    const complete = pieces.filter((p) => p.complete && p.text.length >= 8)
    const latest = complete.length > 0 ? complete[complete.length - 1]! : pieces[pieces.length - 1]
    return (latest?.text ?? '').replace(/[.:;,]+$/, '').trim()
}

export const formatElapsed = (ms: number): string => {
    const s = Math.max(0, Math.floor(ms / 1000))
    if (s < 60) return `${s}s`
    const two = (value: number) => String(value).padStart(2, '0')
    // review C9: from one hour it is hours and minutes ("2h 05m"), not "125m 03s"
    if (s >= 3600) return `${Math.floor(s / 3600)}h ${two(Math.floor((s % 3600) / 60))}m`
    return `${Math.floor(s / 60)}m ${two(s % 60)}s`
}

/** long targets keep their end, where the file name is */
const shortTarget = (text: string, max = 40): string =>
    text.length <= max ? text : `…${text.slice(text.length - (max - 1))}`

interface ActivityInput {
    /** the blocks of the answer December streams now; null when this tab does not stream it */
    blocks: MessageBlock[] | null
    statusMessage?: string
    statusSetAt?: number
    /** the agent has not started yet: no model request can be out */
    awaitsAgent?: boolean
    /** what the computer does before the agent starts, when it is known */
    startStep?: string
}

interface DetectedPhase {
    phase: ActivityPhase
    detail?: string
    retry?: RetryInfo
    /** the thought being written, while thinking */
    thought?: string
}

/** the status the agent sends while the model writes a tool call's input */
// S4-A: a file status names its file after the dots ("Writing... src/app.tsx")
const TOOL_STATUS_PHASES: Array<[RegExp, ActivityPhase]> = [
    [/^(?:Writing|Modifying)\.\.\.(?: (.+))?$/, 'editing'],
    [/^Executing\.\.\.$/, 'running'],
    [/^Searching web\.\.\.$/, 'searching web'],
    [/^(?:Reading|Listing directory|Searching codebase)\.\.\.(?: (.+))?$/, 'exploring'],
]

const toolStatusPhase = (message?: string): { phase: ActivityPhase; detail?: string } | null => {
    const text = message?.trim()
    if (!text) return null
    for (const [pattern, phase] of TOOL_STATUS_PHASES) {
        const match = pattern.exec(text)
        if (!match) continue
        return match[1] ? { phase, detail: shortTarget(match[1]) } : { phase }
    }
    return null
}

/** the phase and its detail from the live answer */
const detectPhase = (input: ActivityInput): DetectedPhase => {
    const blocks = input.blocks
    // a run this tab does not stream (the page opened while it ran): no detail to show
    if (!blocks) return { phase: 'working' }

    const running = blocks.filter(
        (block): block is Extract<MessageBlock, { type: 'command' }> =>
            block.type === 'command' && block.status === 'running'
    )
    if (running.some((block) => classifyTool(block.toolName) === 'question')) {
        return { phase: 'waiting' }
    }

    const retry = parseRetryStatus(input.statusMessage, input.statusSetAt)
    if (retry) return { phase: 'retrying', detail: retry.reason, retry }
    if (input.statusMessage && /compact/i.test(input.statusMessage)) {
        return { phase: 'compacting' }
    }

    if (running.length > 0) {
        const byKind = (...kinds: string[]) =>
            running.filter((block) => kinds.includes(classifyTool(block.toolName)))
        const agents = byKind('agent')
        if (agents.length > 0) {
            if (agents.length > 1) return { phase: 'delegating', detail: `${agents.length} agents` }
            return { phase: 'delegating', detail: agentRole(parseToolInput(agents[0]!.toolInput)) }
        }
        const commands = byKind('command')
        if (commands.length > 0) {
            const text = commandTextOf(parseToolInput(commands[commands.length - 1]!.toolInput))
            return { phase: 'running', detail: text ? shortTarget(text) : undefined }
        }
        const edits = byKind('edit', 'write')
        if (edits.length > 0) {
            const path = toolFilePath(parseToolInput(edits[edits.length - 1]!.toolInput))
            return { phase: 'editing', detail: path ? shortTarget(path) : undefined }
        }
        const web = byKind('web', 'fetch')
        if (web.length > 0) {
            const query = webQuery(parseToolInput(web[web.length - 1]!.toolInput))
            return { phase: 'searching web', detail: query ? shortTarget(query) : undefined }
        }
        const explore = byKind('explore')
        if (explore.length > 0) {
            const block = explore[explore.length - 1]!
            const target = exploreTarget(block.toolName, parseToolInput(block.toolInput))
            return { phase: 'exploring', detail: target ? shortTarget(target) : undefined }
        }
        return { phase: 'running', detail: running[running.length - 1]!.toolName || undefined }
    }

    // the model writes the input of a tool call (a whole file can take a while): the agent
    // names the tool in its status before the call starts
    const toolPhase = toolStatusPhase(input.statusMessage)
    if (toolPhase) return toolPhase

    const last = blocks[blocks.length - 1]
    if (last?.type === 'thinking' && last.isStreaming) {
        return {
            phase: 'thinking',
            detail: thoughtTopic(last.content || '') || undefined,
            thought: last.content || undefined,
        }
    }
    if (last?.type === 'text' && last.content.trim()) {
        // a model that thinks in <think> tags: an open tag is a thought being written
        if (/<(?:thought|think)(?:>| [^>]*>)/i.test(last.content)) {
            const segments = parseInlineThoughtBlocks(last.content, true)
            const tail = segments[segments.length - 1]
            if (tail?.type === 'thought' && tail.isStreaming) {
                return {
                    phase: 'thinking',
                    detail: thoughtTopic(tail.content) || undefined,
                    thought: tail.content || undefined,
                }
            }
        }
        return { phase: 'writing' }
    }
    if (input.awaitsAgent && input.startStep) return { phase: 'starting', detail: input.startStep }
    return { phase: 'thinking' }
}

interface LiveLineTimes {
    now: number
    /** when the turn started: the time shown counts from here */
    turnStartedAt: number
    /** the last time a token, chunk or tool update arrived */
    lastActivityAt: number
    /** the first token of this turn, 0 when none has arrived */
    firstTokenAt: number
    /** when the agent started, after its computer: the provider is waited for from here */
    agentStartedAt?: number
    /** the last time the model said that it works, with nothing to show */
    modelAliveAt?: number
}

/** how long a phase keeps its detail before a new one shows; a start step shows at once */
const detailDwellMs = (phase: ActivityPhase): number =>
    phase === 'starting' ? 0 : phase === 'thinking' ? THOUGHT_DWELL_MS : DETAIL_REFRESH_MS

interface LiveLineView {
    phase: ActivityPhase
    sentence: string
    /** a retry names its reason after the sentence */
    reason?: string
    /** the time and slow-state words after the sentence */
    meta: string
    /** the latest thought sentence, for the line under it */
    thought?: string
    /** the star and the sentence in the warning colour (a stall, a retry, a question) */
    warn: boolean
    /** the star stands still (a question waits for the user) */
    still: boolean
    /** the star breathes slower (a stall) */
    slow: boolean
}

/**
 * Keeps the phase start and the detail latch between renders, so the sentence only changes
 * on a phase change, every 12s, or every 2.5s while thinking; the thought line every 2.5s.
 */
export class ActivityTracker {
    private phase: ActivityPhase | null = null
    private phaseSince = 0
    private detail: string | undefined
    private detailSince = 0
    private thought: string | undefined
    private thoughtSince = 0

    reset(): void {
        this.phase = null
        this.phaseSince = 0
        this.detail = undefined
        this.detailSince = 0
        this.thought = undefined
        this.thoughtSince = 0
    }

    view(input: ActivityInput, times: LiveLineTimes): LiveLineView {
        const detected = detectPhase(input)
        const { now } = times
        const activeMs = Math.max(0, now - times.turnStartedAt)
        const awaitsAgent = Boolean(input.awaitsAgent) && !input.blocks?.length
        // nothing says what a long start waits for: it is not a thought
        if (awaitsAgent && detected.phase === 'thinking' && activeMs >= PROVIDER_WAIT_MS) {
            detected.phase = 'working'
        }
        if (detected.phase !== this.phase) {
            this.phase = detected.phase
            this.phaseSince = now
            this.detail = detected.detail
            this.detailSince = now
        } else if (
            detected.detail !== this.detail &&
            now - this.detailSince >= detailDwellMs(detected.phase)
        ) {
            this.detail = detected.detail
            this.detailSince = now
        } else if (!this.detail && detected.detail) {
            this.detail = detected.detail
            this.detailSince = now
        }

        const sentenceOfThought =
            detected.phase === 'thinking' && detected.thought
                ? latestThoughtSentence(detected.thought)
                : ''
        if (!sentenceOfThought) {
            this.thought = undefined
        } else if (
            sentenceOfThought !== this.thought &&
            (!this.thought || now - this.thoughtSince >= THOUGHT_DWELL_MS)
        ) {
            this.thought = sentenceOfThought
            this.thoughtSince = now
        }

        const phase = detected.phase
        const elapsed = activeMs >= SHOW_TIME_AFTER_MS ? formatElapsed(activeMs) : ''

        if (phase === 'waiting') {
            return {
                phase,
                sentence: activitySentence(phase),
                meta: '',
                warn: true,
                still: true,
                slow: false,
            }
        }

        const streamsHere = input.blocks !== null
        const noTokenYet = times.firstTokenAt === 0
        const agentSince = Math.max(times.agentStartedAt ?? 0, times.turnStartedAt)
        // a long thought can show nothing for minutes. the model says that it works then:
        // the provider is not silent, and nobody waits for its first answer
        const aliveAt = times.modelAliveAt ?? 0
        const quietMs = now - Math.max(times.lastActivityAt, agentSince, aliveAt)
        const stalled =
            streamsHere &&
            !awaitsAgent &&
            (phase === 'thinking' || phase === 'writing') &&
            quietMs >= STALL_MS
        const retry = detected.retry

        const meta: string[] = []
        if (phase === 'retrying' && retry) {
            if (retry.nextAt !== undefined) {
                meta.push(`next try in ${Math.max(0, Math.ceil((retry.nextAt - now) / 1000))}s`)
            }
            meta.push(
                retry.max ? `attempt ${retry.attempt} of ${retry.max}` : `attempt ${retry.attempt}`
            )
        } else {
            if (elapsed) meta.push(elapsed)
            if (stalled) meta.push(`no response for ${Math.floor(quietMs / 1000)}s`)
            else if (
                streamsHere &&
                !awaitsAgent &&
                noTokenYet &&
                aliveAt < agentSince &&
                now - agentSince >= PROVIDER_WAIT_MS
            ) {
                meta.push('waiting on provider')
            } else if (now - this.phaseSince >= LONG_PHASE_MS) meta.push('still on it')
        }

        return {
            phase,
            sentence: activitySentence(
                phase,
                phase === 'retrying' ? undefined : this.detail,
                stalled
            ),
            reason: phase === 'retrying' && retry ? retry.reason : undefined,
            meta: meta.join(' · '),
            thought: this.thought,
            warn: stalled || phase === 'retrying',
            still: false,
            slow: stalled,
        }
    }
}
