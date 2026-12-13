import { normalizeSessionTitle, stripTitleMarkup } from '@december/shared'

import type { LLMProvider, ProviderStreamChunk } from '@december/providers'
import type { AgentMessage } from '@december/shared'

// the titles that need no model live in @december/shared, so the server makes the same
// prompt title as the terminal
export {
    MAX_SESSION_TITLE_LENGTH,
    deriveTitleFromPrompt,
    normalizeSessionTitle,
} from '@december/shared'

/**
 * how a session got its title. the order is also the priority:
 * a `manual` title is never replaced by an automatic one, and a `prompt`
 * title (cut from the first prompt) is upgraded to an `auto` (llm) title once.
 */
export type SessionTitleSource = 'prompt' | 'auto' | 'manual'

export interface SessionMeta {
    title?: string
    titleSource?: SessionTitleSource
}

const TRANSCRIPT_CHAR_BUDGET = 2400
const TITLE_TIMEOUT_MS = 15_000

const TITLE_SYSTEM_PROMPT = `You name coding sessions. Read the conversation and reply with one short title of 3 to 6 words that says what the session is about.

Rules:
- Reply with the title only. No quotes, no markdown, no trailing period.
- Use sentence case, for example: Fix rewind snapshot ordering
- Prefer concrete nouns from the conversation (files, features, bugs) over generic words like "help" or "question".`

/**
 * cleans raw model output into a title. models sometimes add a label,
 * quotes, markdown, or a second line, so this keeps only the title itself.
 */
export function cleanGeneratedTitle(raw: string): string {
    const firstLine =
        (raw || '')
            .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
            .split('\n')
            .map((l) => l.trim())
            .find((l) => l.length > 0) || ''
    const cleaned = firstLine
        .replace(/^#+\s*/, '')
        .replace(/^(session\s+)?title\s*:\s*/i, '')
        .replace(/^[*_`"'“‘]+|[*_`"'”’]+$/g, '')
        .replace(/[.!]+$/, '')
        .trim()
    return normalizeSessionTitle(cleaned)
}

function messageText(msg: AgentMessage): string {
    const content: unknown = (msg as any).content
    if (typeof content === 'string') return content
    if (Array.isArray(content)) {
        return content
            .map((part: any) => (typeof part === 'string' ? part : part?.text || ''))
            .join(' ')
    }
    return ''
}

/**
 * builds a short transcript of the user and assistant text (no tool output),
 * shared fairly between the start of the session and its latest turns.
 */
export function buildTitleTranscript(messages: AgentMessage[]): string {
    const lines: string[] = []
    for (const msg of messages) {
        if (msg.role !== 'user' && msg.role !== 'assistant') continue
        const text = stripTitleMarkup(messageText(msg))
        if (!text) continue
        lines.push(`${msg.role === 'user' ? 'User' : 'Assistant'}: ${text.slice(0, 600)}`)
    }
    const full = lines.join('\n')
    if (full.length <= TRANSCRIPT_CHAR_BUDGET) return full
    const half = Math.floor(TRANSCRIPT_CHAR_BUDGET / 2)
    return `${full.slice(0, half)}\n...\n${full.slice(-half)}`
}

export interface GenerateSessionTitleData {
    llm: LLMProvider
    messages: AgentMessage[]
    modelOptions?: Record<string, any>
    signal?: AbortSignal
    /** the token counts of the call, for a caller that pays for it (the cloud worker) */
    onUsage?: (usage: Extract<ProviderStreamChunk, { type: 'usage' }>) => void
}

/**
 * asks the session's own model for a short title. returns an empty string
 * when there is nothing to name or the call fails, so callers can keep
 * their fallback title.
 */
export async function generateSessionTitle(data: GenerateSessionTitleData): Promise<string> {
    const { llm, messages, modelOptions, signal, onUsage } = data
    const transcript = buildTitleTranscript(messages)
    if (!transcript) return ''

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TITLE_TIMEOUT_MS)
    const onParentAbort = () => controller.abort()
    signal?.addEventListener('abort', onParentAbort, { once: true })

    try {
        const stream = llm.stream(
            [{ role: 'user', content: `Conversation:\n${transcript}\n\nTitle:` }],
            undefined,
            TITLE_SYSTEM_PROMPT,
            { ...modelOptions, thinkingLevel: 'off' },
            controller.signal
        )
        let raw = ''
        for await (const chunk of stream) {
            if (controller.signal.aborted) break
            if (chunk.type === 'text') {
                raw += chunk.text
                if (raw.length > 400) break
            } else if (chunk.type === 'usage') {
                onUsage?.(chunk)
            }
        }
        return cleanGeneratedTitle(raw)
    } catch {
        // Intentionally swallowed: the caller keeps its fallback title
        return ''
    } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onParentAbort)
    }
}
