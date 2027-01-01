import { newestSentence } from '@december/shared/thought'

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
/** a thought sentence stays at least this long, so it can be read */
const THOUGHT_HOLD_MS = 2_500
/** a thought that did not grow for this long has a complete last sentence */
const THOUGHT_SETTLED_MS = 400
const SHOW_TIME_AFTER_MS = 3_000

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
            return 'Thinking'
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
    phase === 'starting' ? 0 : DETAIL_REFRESH_MS

interface LiveLineView {
    phase: ActivityPhase
    sentence: string
    /** a retry names its reason after the sentence */
    reason?: string
    /** the time and slow-state words after the sentence */
    meta: string
    /** the sentence is the model's own thought (T1-B): it may take three lines */
    isThought: boolean
    /** the star and the sentence in the warning colour (a stall, a retry, a question) */
    warn: boolean
    /** the star stands still (a question waits for the user) */
    still: boolean
    /** the star breathes slower (a stall) */
    slow: boolean
}

/**
 * Keeps the phase start and the detail latch between renders, so the sentence only changes
 * on a phase change or every 12s, and a thought sentence every 2.5s.
 */
export class ActivityTracker {
    private phase: ActivityPhase | null = null
    private phaseSince = 0
    private detail: string | undefined
    private detailSince = 0
    private thought = ''
    private thoughtSince = 0
    /** the live thought as last read, so its text is only split when it changes */
    private thoughtSeen: { content: string; at: number; settled: boolean } | null = null
    private newestThought = ''

    reset(): void {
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

    /** the sentence to show of the live thought: always complete, gone once a step starts */
    private updateThought(content: string | undefined, now: number): void {
        if (!content) {
            this.clearThought()
            return
        }
        const seen = this.thoughtSeen
        if (!seen || seen.content !== content) {
            this.thoughtSeen = { content, at: now, settled: false }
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

        this.updateThought(detected.phase === 'thinking' ? detected.thought : undefined, now)

        const phase = detected.phase
        const elapsed = activeMs >= SHOW_TIME_AFTER_MS ? formatElapsed(activeMs) : ''

        if (phase === 'waiting') {
            return {
                phase,
                sentence: activitySentence(phase),
                meta: '',
                isThought: false,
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

        // T1-B: the thought is the sentence, with no time beside it. A provider that went
        // silent goes first: then the thought is old
        const isThought = !stalled && Boolean(this.thought)
        return {
            phase,
            sentence: isThought
                ? this.thought
                : activitySentence(phase, phase === 'retrying' ? undefined : this.detail, stalled),
            reason: phase === 'retrying' && retry ? retry.reason : undefined,
            meta: isThought ? '' : meta.join(' · '),
            isThought,
            warn: stalled || phase === 'retrying',
            still: false,
            slow: stalled,
        }
    }
}
