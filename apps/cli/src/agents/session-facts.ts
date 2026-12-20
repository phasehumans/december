import type { AgentFileChange, MessageItem } from '@december/tui'

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/g

/** U5-A: lines added and removed over the session, from its end-of-turn summaries */
export function sumChanges(messages: MessageItem[]): { added: number; removed: number } {
    let added = 0
    let removed = 0
    for (const m of messages) {
        for (const f of m.summary?.files ?? []) {
            added += f.added || 0
            removed += f.removed || 0
        }
    }
    return { added, removed }
}

/** U5-A: the newest pull request the session opened or named (a github.com/.../pull/N link) */
export function findPullRequestLink(
    messages: MessageItem[]
): { number: number; url: string } | undefined {
    for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i]!
        const text = `${m.toolCall?.output ?? ''}\n${m.role === 'assistant' ? (m.content ?? '') : ''}`
        let last: { number: number; url: string } | undefined
        for (const match of text.matchAll(PR_URL))
            last = { number: Number(match[1]), url: match[0] }
        if (last) return last
    }
    return undefined
}

export function findPullRequest(messages: MessageItem[]): number | undefined {
    return findPullRequestLink(messages)?.number
}

/** O7-A: the time the session's turns took, from their end-of-turn summaries */
export function sumWorkedMs(messages: MessageItem[]): number {
    let ms = 0
    for (const m of messages) ms += m.summary?.durationMs || 0
    return ms
}

const MAX_DIFF_LINES_PER_FILE = 300
const MAX_FILES = 60

/** O1-A: a unified diff (`git diff`) as the Changes tab's files, each with its own diff */
export function parseUnifiedDiff(text: string): AgentFileChange[] {
    const files: AgentFileChange[] = []
    let current: (AgentFileChange & { lines: string[] }) | null = null
    const finish = () => {
        if (!current) return
        const { lines, ...file } = current
        const shown = lines.slice(0, MAX_DIFF_LINES_PER_FILE)
        if (lines.length > shown.length) shown.push(`… ${lines.length - shown.length} more lines`)
        files.push({ ...file, diff: shown.join('\n') })
        current = null
    }
    for (const line of text.split('\n')) {
        if (line.startsWith('diff --git ')) {
            finish()
            if (files.length >= MAX_FILES) break
            const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line)
            current = {
                path: match?.[2] ?? line.slice(11),
                status: 'modified',
                added: 0,
                removed: 0,
                lines: [line],
            }
            continue
        }
        if (!current) continue
        if (line.startsWith('new file mode')) current.status = 'added'
        else if (line.startsWith('deleted file mode')) current.status = 'deleted'
        else if (line.startsWith('+') && !line.startsWith('+++')) current.added += 1
        else if (line.startsWith('-') && !line.startsWith('---')) current.removed += 1
        current.lines.push(line)
    }
    finish()
    return files
}

/** a diff of the snapshot changes (as /diff has them), cut down for the socket */
export function trimChanges(
    changes: {
        path: string
        status?: string
        additions: number
        deletions: number
        diff?: string
    }[]
): AgentFileChange[] {
    return changes.slice(0, MAX_FILES).map((c) => {
        const lines = (c.diff ?? '').split('\n')
        const shown = lines.slice(0, MAX_DIFF_LINES_PER_FILE)
        if (lines.length > shown.length) shown.push(`… ${lines.length - shown.length} more lines`)
        return {
            path: c.path,
            status:
                c.status === 'added' || c.status === 'deleted' || c.status === 'modified'
                    ? c.status
                    : undefined,
            added: c.additions,
            removed: c.deletions,
            diff: shown.join('\n'),
        }
    })
}

/** the last turn ended on an error (no prompt after the error) */
export function lastTurnFailed(messages: MessageItem[]): boolean {
    for (let i = messages.length - 1; i >= 0; i--) {
        const role = messages[i]!.role
        if (role === 'error') return true
        if (role === 'user' || role === 'assistant' || role === 'tool') return false
    }
    return false
}

const MAX_TEXT = 6_000
const MAX_OUTPUT = 4_000
const MAX_INPUT_JSON = 20_000

function tail(text: string | undefined, max: number): string | undefined {
    if (!text || text.length <= max) return text
    return `…${text.slice(text.length - max)}`
}

/**
 * The newest messages of a chat, cut down to send over the socket: long text, tool
 * output and very large tool input are shortened. The preview only shows the tail.
 */
export function trimForTransfer(messages: MessageItem[], limit = 60): MessageItem[] {
    return messages.slice(-limit).map((m) => {
        const out: MessageItem = { ...m }
        if (out.content) out.content = tail(out.content, MAX_TEXT)
        if (out.text) out.text = tail(out.text, MAX_TEXT)
        if (m.toolCall) {
            const tc = { ...m.toolCall }
            tc.output = tail(tc.output, MAX_OUTPUT)
            if (tc.input !== undefined) {
                let size: number
                try {
                    size = JSON.stringify(tc.input)?.length ?? 0
                } catch {
                    // Intentionally swallowed: an input that cannot be serialized is dropped below
                    size = Infinity
                }
                if (size > MAX_INPUT_JSON) tc.input = undefined
            }
            out.toolCall = tc
        }
        return out
    })
}
