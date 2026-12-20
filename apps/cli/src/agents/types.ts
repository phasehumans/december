import type {
    AgentAnswer,
    AgentFileChange,
    AgentState,
    AgentWaiting,
    MessageItem,
} from '@december/tui'

/**
 * The status file a live December process writes to ~/.december/run/<pid>.json (B1).
 * Other terminals read it for /agents and the "need you" count.
 */
export interface LiveStatus {
    version: 1
    pid: number
    /** where the process answers (a unix socket, or a named pipe on Windows) */
    socket: string
    sessionId: string
    title?: string
    cwd: string
    repo?: string
    branch?: string
    state: AgentState
    /** U1-A: the activity sentence while a turn runs */
    activity?: string
    waiting?: AgentWaiting
    added?: number
    removed?: number
    pr?: number
    prUrl?: string
    /** O7-A: the model's display name, the time in turns, and what it used */
    model?: string
    workedMs?: number
    tokens?: number
    /** only when the price is known and the user pays per token */
    costCents?: number
    /** false for a new session with no prompt yet: /agents leaves it out */
    hasMessages: boolean
    /** epoch ms the current state began (the age in the row) */
    since: number
    /** epoch ms the last turn ended in this process */
    turnEndedAt?: number
}

/** one request per connection, one JSON line each way */
export type AgentsRequest =
    | { op: 'chat'; limit?: number }
    | { op: 'answer'; key: string; answer: AgentAnswer }
    | { op: 'interrupt' }
    | { op: 'reply'; text: string }
    | { op: 'changes' }

export type AgentsResponse =
    | { ok: true; messages?: MessageItem[]; changes?: AgentFileChange[] }
    | { ok: false; error: string }

/** what the publisher reads from and does to the session open in this terminal */
export interface LiveSessionHost {
    sessionId(): string
    title(): string | undefined
    messages(): MessageItem[]
    isStreaming(): boolean
    pendingPrompt(): AgentWaiting | null
    answer(key: string, answer: AgentAnswer): string | void
    interrupt(): string | void
    reply(text: string): string | void
    /** O7-A */
    model(): string | undefined
    usage(): { tokens: number; costCents?: number } | undefined
    /** O1-A: the session's changes as /diff has them; null when there are none yet */
    changes(): Promise<AgentFileChange[] | null>
}
