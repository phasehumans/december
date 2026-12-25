import { isToolErrorText, stripTitleMarkup } from '@december/shared'

import { isStopCheckMessage } from './utils/verify-stop-check'

import type { LLMProvider } from '@december/providers'
import type { AgentMessage } from '@december/shared'

// A1-A / A2-A: after some turns the prompt box shows a grey guess of the next prompt.
// It shows only when the turn ends with a clear next step: a question or an offer in the
// reply, a failed step, or files that changed. The model may still answer NONE.

const SUGGESTION_TIMEOUT_MS = 5_000
const MAX_SUGGESTION_LENGTH = 80
const PROMPT_CHAR_BUDGET = 600
const REPLY_CHAR_BUDGET = 1200

const SUGGESTION_SYSTEM_PROMPT = `You guess the next message a developer will send to their coding agent.

Read the developer's last message and the end of the agent's reply. If there is a clear next step (a question, an offer, a failure to fix, or changed files that were not tested or committed yet), write the developer's likely next message.

Rules:
- 2 to 8 words, lowercase, in the developer's voice, for example: run the full test suite
- Reply with the message only. No quotes, no markdown, no trailing period.
- Do not repeat a step that the agent already did.
- If there is no clear next step, or you are not sure, reply with NONE.`

/** The offers and questions that make a next prompt likely */
const NEXT_STEP_PATTERN =
    /\?|\b(want me to|should i|shall i|would you like|do you want|let me know|next step|i can also|you could|if you want)\b/i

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

interface LastTurn {
    prompt: string
    reply: string
    failed: boolean
    /** an edit or write tool ran */
    changedFiles: boolean
    /** the last shell commands, so the guess does not repeat one */
    commands: string[]
}

const EDIT_TOOLS = new Set(['edit', 'edit_file', 'edit_diff', 'write', 'write_file'])
const MAX_COMMANDS = 5
const MAX_COMMAND_LENGTH = 120

function commandOf(input: unknown): string {
    try {
        const parsed: any = typeof input === 'string' ? JSON.parse(input) : input
        const command = parsed?.command
        return typeof command === 'string' ? command.trim().slice(0, MAX_COMMAND_LENGTH) : ''
    } catch {
        // Intentionally swallowed: a command that does not parse is left out
        return ''
    }
}

/** The last user prompt, the agent's final reply text after it, and whether a step failed */
export function lastTurnOf(messages: AgentMessage[]): LastTurn | null {
    let start = -1
    for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i]!
        if (
            msg.role === 'user' &&
            !msg.isUI &&
            !isStopCheckMessage(msg.content) &&
            messageText(msg).trim()
        ) {
            start = i
            break
        }
    }
    if (start === -1) return null

    let reply = ''
    let failed = false
    let changedFiles = false
    const commands: string[] = []
    for (let i = start + 1; i < messages.length; i++) {
        const msg = messages[i]!
        if (msg.role === 'tool') {
            if (msg.isError || isToolErrorText(messageText(msg))) failed = true
            continue
        }
        if (msg.role === 'assistant') {
            const text = messageText(msg).trim()
            if (text) reply = text
            for (const call of msg.toolCalls ?? []) {
                if (EDIT_TOOLS.has(call.name)) changedFiles = true
                const command = call.name === 'bash' ? commandOf(call.input) : ''
                if (command) commands.push(command)
            }
        }
    }
    if (!reply) return null
    return {
        prompt: messageText(messages[start]!).trim(),
        reply,
        failed,
        changedFiles,
        commands: commands.slice(-MAX_COMMANDS),
    }
}

/** A2-A: true when the last turn ends with a question or an offer, failed, or changed files */
export function hasClearNextStep(messages: AgentMessage[]): boolean {
    const turn = lastTurnOf(messages)
    if (!turn) return false
    if (turn.failed || turn.changedFiles) return true
    // code blocks are dropped first, so a `?` in code does not count
    const tail = stripTitleMarkup(turn.reply).slice(-400)
    return NEXT_STEP_PATTERN.test(tail)
}

/**
 * Cleans raw model output into one short prompt, or an empty string when the model
 * said NONE or wrote something that does not look like a prompt.
 */
export function cleanPromptSuggestion(raw: string): string {
    const firstLine =
        (raw || '')
            .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
            .split('\n')
            .map((l) => l.trim())
            .find((l) => l.length > 0) || ''
    const cleaned = stripTitleMarkup(firstLine)
        .replace(/^(next\s+)?(message|prompt|suggestion)\s*:\s*/i, '')
        .replace(/^[*_`"'“‘]+|[*_`"'”’]+$/g, '')
        .replace(/[.!]+$/, '')
        .replace(/\s+/g, ' ')
        .trim()
    if (!cleaned || /^none\b/i.test(cleaned)) return ''
    // a slash command would run something when sent; the box only offers plain prompts
    if (cleaned.startsWith('/')) return ''
    if (cleaned.length < 3 || cleaned.length > MAX_SUGGESTION_LENGTH) return ''
    return cleaned.toLowerCase()
}

export interface GeneratePromptSuggestionData {
    llm: LLMProvider
    messages: AgentMessage[]
    modelOptions?: Record<string, any>
    signal?: AbortSignal
}

/**
 * Asks the session's own model (Q1-a) for the next prompt. Returns an empty string when
 * the turn has no clear next step, the model says NONE, or the call fails or times out.
 */
export async function generatePromptSuggestion(
    data: GeneratePromptSuggestionData
): Promise<string> {
    const { llm, messages, modelOptions, signal } = data
    if (!hasClearNextStep(messages)) return ''
    const turn = lastTurnOf(messages)
    if (!turn) return ''

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), SUGGESTION_TIMEOUT_MS)
    const onParentAbort = () => controller.abort()
    signal?.addEventListener('abort', onParentAbort, { once: true })

    const prompt = stripTitleMarkup(turn.prompt).slice(0, PROMPT_CHAR_BUDGET)
    const reply = stripTitleMarkup(turn.reply).slice(-REPLY_CHAR_BUDGET)
    const notes = [
        turn.failed ? '(A step in this turn failed.)' : '',
        turn.changedFiles ? '(This turn changed files.)' : '',
        turn.commands.length > 0 ? `Commands the agent ran:\n${turn.commands.join('\n')}` : '',
    ]
        .filter(Boolean)
        .map((note) => `\n\n${note}`)
        .join('')

    try {
        const stream = llm.stream(
            [
                {
                    role: 'user',
                    content: `Developer:\n${prompt}\n\nEnd of the agent's reply:\n${reply}${notes}\n\nNext message:`,
                },
            ],
            undefined,
            SUGGESTION_SYSTEM_PROMPT,
            { ...modelOptions, thinkingLevel: 'off' },
            controller.signal
        )
        let raw = ''
        for await (const chunk of stream) {
            if (controller.signal.aborted) break
            if (chunk.type === 'text') {
                raw += chunk.text
                if (raw.length > 300) break
            }
        }
        if (controller.signal.aborted) return ''
        return cleanPromptSuggestion(raw)
    } catch {
        // Intentionally swallowed: no suggestion is shown
        return ''
    } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onParentAbort)
    }
}
