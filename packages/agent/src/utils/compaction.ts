import { DEFAULT_CONTEXT_WINDOW, resolveContextWindow } from '@december/providers'

import type { UsageChunk } from '../usage-sink'
import type { LLMProvider } from '@december/providers'
import type { Message, AgentMessage } from '@december/shared'

/** context window assumed when the model is unknown */
export const DEFAULT_MAX_TOKENS = DEFAULT_CONTEXT_WINDOW
/** old tool results are only cleared once the context is this full */
export const PRUNE_THRESHOLD_RATIO = 0.6
/** the summary compaction runs once the context is this full */
export const COMPACT_THRESHOLD_RATIO = 0.8
export const DEFAULT_MAX_TURNS_THRESHOLD = 15
export const PRUNE_PROTECT_TOKENS = 40_000
export const PRUNE_MINIMUM_SAVINGS = 15_000
export const PRUNE_PROTECT_STEPS = 3
export const PRUNE_PROTECTED_TOOLS = new Set(['skill'])

/** The context window to compact against: the given limit, else the model's window, else 500k. */
export function resolveContextLimit(
    maxTokens?: number,
    modelOptions?: Record<string, any>
): number {
    if (maxTokens) return maxTokens
    const modelName = modelOptions?.model
    const known =
        typeof modelName === 'string' ? resolveContextWindow({ model: modelName }) : undefined
    return known ?? DEFAULT_MAX_TOKENS
}

export interface PruneOptions {
    protectTokens?: number
    minSavings?: number
    protectedTools?: Set<string>
    protectSteps?: number
}

export function pruneToolResults(
    messages: (AgentMessage | Message)[],
    options?: PruneOptions
): {
    pruned: boolean
    tokensSaved: number
} {
    const protectTokens = options?.protectTokens ?? PRUNE_PROTECT_TOKENS
    const minSavings = options?.minSavings ?? PRUNE_MINIMUM_SAVINGS
    const protectedTools = options?.protectedTools ?? PRUNE_PROTECTED_TOOLS
    const protectSteps = options?.protectSteps ?? PRUNE_PROTECT_STEPS

    const toolCallMap = new Map<string, string>()
    for (const msg of messages) {
        if (msg.toolCalls) {
            for (const tc of msg.toolCalls) {
                if (tc.id && tc.name) {
                    toolCallMap.set(tc.id, tc.name)
                }
            }
        }
    }

    let totalToolTokens = 0
    let tokensToPrune = 0
    const indicesToPrune: number[] = []

    // Scan backwards, protecting recent turns and execution steps
    let userTurns = 0
    let agentSteps = 0
    for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i]
        if (!msg) continue

        if (msg.role === 'user') {
            userTurns++
        }
        if (msg.role === 'assistant' && (msg.toolCalls?.length || 0) > 0) {
            agentSteps++
        }

        if (userTurns < 2 && agentSteps < protectSteps) {
            // Preserve recent user turns and recent agent steps untouched
            continue
        }

        if (msg.role === 'tool') {
            const toolName =
                (msg.toolCallId ? toolCallMap.get(msg.toolCallId) : undefined) ||
                (msg as any).name ||
                ''
            if (protectedTools.has(toolName)) {
                continue
            }

            if (msg.content === '[Old tool result content cleared]') {
                continue
            }

            const outputText =
                typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content)
            const tokenEstimate = Math.ceil(outputText.length / 4)
            totalToolTokens += tokenEstimate

            if (totalToolTokens > protectTokens) {
                tokensToPrune += tokenEstimate
                indicesToPrune.push(i)
            }
        }
    }

    if (tokensToPrune < minSavings) {
        return { pruned: false, tokensSaved: 0 }
    }

    for (const idx of indicesToPrune) {
        const target = messages[idx]
        if (target) {
            target.content = '[Old tool result content cleared]'
            delete target.images
        }
    }

    return { pruned: true, tokensSaved: tokensToPrune }
}

export interface FileManifests {
    readFiles: string[]
    modifiedFiles: string[]
}

export function extractFileManifests(
    messages: (Message | AgentMessage)[],
    previousSummary?: string
): FileManifests {
    const readSet = new Set<string>()
    const modifiedSet = new Set<string>()

    if (previousSummary) {
        const readMatch = previousSummary.match(/<read-files>([\s\S]*?)<\/read-files>/)
        if (readMatch && readMatch[1]) {
            readMatch[1]
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean)
                .forEach((f) => readSet.add(f))
        }

        const modMatch = previousSummary.match(/<modified-files>([\s\S]*?)<\/modified-files>/)
        if (modMatch && modMatch[1]) {
            modMatch[1]
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean)
                .forEach((f) => modifiedSet.add(f))
        }
    }

    for (const msg of messages) {
        if (!msg.toolCalls) continue
        for (const tc of msg.toolCalls) {
            let parsedInput: any = {}
            if (typeof tc.input === 'string') {
                try {
                    parsedInput = JSON.parse(tc.input)
                } catch {
                    // Intentionally swallowed: tool call input was not valid JSON
                }
            } else if (tc.input && typeof tc.input === 'object') {
                parsedInput = tc.input
            }

            const rawPath =
                parsedInput.path ||
                parsedInput.filePath ||
                parsedInput.TargetFile ||
                parsedInput.AbsolutePath ||
                parsedInput.file

            if (typeof rawPath === 'string' && rawPath.trim().length > 0) {
                const targetPath = rawPath.trim()
                const toolName = tc.name.toLowerCase()

                if (
                    [
                        'write_file',
                        'write',
                        'write_to_file',
                        'edit_file',
                        'edit',
                        'edit_diff',
                        'replace_file_content',
                    ].includes(toolName)
                ) {
                    modifiedSet.add(targetPath)
                } else if (['read_file', 'read', 'view_file'].includes(toolName)) {
                    readSet.add(targetPath)
                }
            }
        }
    }

    // Partition: readFiles are read-only (not in modifiedFiles)
    for (const mod of modifiedSet) {
        readSet.delete(mod)
    }

    return {
        readFiles: Array.from(readSet).sort(),
        modifiedFiles: Array.from(modifiedSet).sort(),
    }
}

export function formatFileManifestsXml(manifests: FileManifests): string {
    const parts: string[] = []
    if (manifests.readFiles.length > 0) {
        parts.push(`<read-files>\n${manifests.readFiles.join('\n')}\n</read-files>`)
    }
    if (manifests.modifiedFiles.length > 0) {
        parts.push(`<modified-files>\n${manifests.modifiedFiles.join('\n')}\n</modified-files>`)
    }
    return parts.join('\n\n')
}

/** about what a 1024x768 screenshot costs a model that reads images */
const IMAGE_TOKEN_ESTIMATE = 1500

export function estimateTokens(messages: Message[]): number {
    return messages.reduce((acc, msg) => {
        const text = msg.content || ''
        const toolInput = msg.toolCalls?.map((t) => t.input).join('') || ''
        const images = (msg.images?.length || 0) * IMAGE_TOKEN_ESTIMATE
        return acc + Math.ceil((text.length + toolInput.length) / 4) + images
    }, 0)
}

export function isSafeCompactionBoundary(
    messages: (Message | AgentMessage)[],
    splitIndex: number,
    startIndex: number = 0
): boolean {
    if (splitIndex <= startIndex || splitIndex >= messages.length) {
        return false
    }

    // 1. Boundary message cannot be a tool result
    if (messages[splitIndex]?.role === 'tool') {
        return false
    }

    // 2. Gather all toolCall IDs dispatched before splitIndex (in middleHistory)
    const preCallIds = new Set<string>()
    for (let i = startIndex; i < splitIndex; i++) {
        const msg = messages[i]
        if (msg?.toolCalls) {
            for (const tc of msg.toolCalls) {
                if (tc.id) preCallIds.add(tc.id)
            }
        }
    }

    // 3. Ensure no tool result at or after splitIndex belongs to a tool call dispatched before splitIndex
    for (let i = splitIndex; i < messages.length; i++) {
        const msg = messages[i]
        if (msg?.role === 'tool' && msg.toolCallId && preCallIds.has(msg.toolCallId)) {
            return false // Orphaned tool result!
        }
    }

    // 4. Ensure no tool result before splitIndex belongs to a tool call dispatched at or after splitIndex
    const postCallIds = new Set<string>()
    for (let i = splitIndex; i < messages.length; i++) {
        const msg = messages[i]
        if (msg?.toolCalls) {
            for (const tc of msg.toolCalls) {
                if (tc.id) postCallIds.add(tc.id)
            }
        }
    }
    for (let i = startIndex; i < splitIndex; i++) {
        const msg = messages[i]
        if (msg?.role === 'tool' && msg.toolCallId && postCallIds.has(msg.toolCallId)) {
            return false // Tool result separated from call!
        }
    }

    return true
}

export function findSafeCompactionBoundary(
    messages: (Message | AgentMessage)[],
    targetIndex: number,
    startIndex: number = 1
): number {
    if (isSafeCompactionBoundary(messages, targetIndex, startIndex)) {
        return targetIndex
    }

    const maxDelta = messages.length
    for (let delta = 1; delta < maxDelta; delta++) {
        const left = targetIndex - delta
        if (left > startIndex && isSafeCompactionBoundary(messages, left, startIndex)) {
            return left
        }

        const right = targetIndex + delta
        if (right < messages.length && isSafeCompactionBoundary(messages, right, startIndex)) {
            return right
        }
    }

    return targetIndex
}

export interface CompactionOptions {
    maxTurns?: number
    minTokens?: number
    onStatus?: (status: string) => void
    /** compact now, without waiting for the context or turn threshold (used by /compact) */
    force?: boolean
    /** extra instructions for the summary, e.g. "keep the auth refactor details" */
    focus?: string
    /** the context size as the provider counted it, used instead of the estimate when known */
    currentTokens?: number
    /** the summary call's usage, so it is charged like any model call */
    onUsage?: (usage: UsageChunk) => void
}

/** messages kept as-is after a forced compaction (about two turns) */
export const FORCED_PROTECTED_TAIL = 4

export async function compactContextIfNeeded(
    messages: Message[],
    llm: LLMProvider,
    maxTokens?: number,
    modelOptions?: Record<string, any>,
    signal?: AbortSignal,
    options?: CompactionOptions
): Promise<Message[]> {
    const limit = resolveContextLimit(maxTokens, modelOptions)

    const currentTokens = options?.currentTokens ?? estimateTokens(messages)
    const userTurnCount = messages.filter((m) => m.role === 'user' && !(m as any).isUI).length
    const maxTurns = options?.maxTurns
    const minTokens = options?.minTokens ?? 0
    const exceedsTurnThreshold =
        typeof maxTurns === 'number' && userTurnCount > maxTurns && currentTokens >= minTokens
    const exceedsTokenThreshold =
        currentTokens >= limit * COMPACT_THRESHOLD_RATIO && currentTokens >= minTokens

    const force = options?.force === true

    // trigger at 80% capacity or when exceeding maxTurns threshold (if explicitly configured)
    if (!force && !exceedsTokenThreshold && !exceedsTurnThreshold) {
        return messages
    }

    // always protect system prompt (index 0) and the last 20 messages (approx 10 turns).
    // a forced compaction keeps only the last few messages.
    const PROTECTED_TAIL = 20
    const protectedCount = force
        ? FORCED_PROTECTED_TAIL
        : messages.length > PROTECTED_TAIL + 1
          ? PROTECTED_TAIL
          : exceedsTurnThreshold
            ? Math.max(2, Math.floor(messages.length / 2))
            : PROTECTED_TAIL

    if (messages.length <= protectedCount + 1) {
        return messages // not enough messages to compact
    }

    const hasSystemPrompt = messages[0]?.role === 'system'
    const systemPrompt = hasSystemPrompt ? messages[0]! : undefined
    const historyStartIndex = hasSystemPrompt ? 1 : 0

    const targetIndex = messages.length - protectedCount
    const safeSplitIndex = findSafeCompactionBoundary(messages, targetIndex, historyStartIndex)

    if (safeSplitIndex <= historyStartIndex || safeSplitIndex >= messages.length) {
        return messages // Not enough messages to safely compact
    }

    const middleHistory = messages.slice(historyStartIndex, safeSplitIndex)
    const recentHistory = messages.slice(safeSplitIndex)

    const firstMiddle = middleHistory[0]
    const hasPreviousSummary =
        Boolean(firstMiddle) &&
        (firstMiddle!.role === 'system' || firstMiddle!.role === 'user') &&
        firstMiddle!.content.includes('[COMPACTED HISTORY SUMMARY]')
    let previousSummaryText = ''
    let messagesToSummarize = middleHistory

    if (hasPreviousSummary && firstMiddle) {
        previousSummaryText = firstMiddle.content.replace('[COMPACTED HISTORY SUMMARY]\n', '')
        messagesToSummarize = middleHistory.slice(1)
    }

    if (messagesToSummarize.length === 0) {
        return messages
    }

    const fileManifests = extractFileManifests(messagesToSummarize, previousSummaryText)

    const historyText = messagesToSummarize
        .map((m) => {
            let txt = `[${m.role.toUpperCase()}]: ${m.content}`
            if (m.toolCalls) {
                txt += `\n[TOOL CALLS]: ${JSON.stringify(m.toolCalls)}`
            }
            return txt
        })
        .join('\n\n')

    const SYSTEM_PROMPT = `You are December's internal memory manager. Your task is to read a conversation between the user and December, then produce a structured context checkpoint that December will use to continue its work seamlessly.

Do NOT continue the conversation. Do NOT respond to any questions. ONLY output the structured summary using the exact format below.`

    const INITIAL_SUMMARY_PROMPT = `The messages above represent a conversation that needs to be summarized. Create a structured memory checkpoint:

## Goal
[What is the user trying to accomplish? List multiple items if applicable.]

## Constraints & Preferences
- [Any rules, constraints, or preferences mentioned by the user]
- [Or "(none)" if none were mentioned]

## Progress
### Done
- [x] [Completed tasks, created files, or finalized changes]

### In Progress
- [ ] [The exact work that is currently underway]

### Blocked
- [Issues preventing progress, failing tests, or missing API keys]

## File & Code State
- **Modified/Created Files**: [Exact absolute file paths touched or created]
- **Active Symbols & Line References**: [Key classes, functions, interfaces, or line ranges under active work]

## Key Decisions & Architecture
- **[Decision]**: [Brief rationale on architectural or code choices]

## Next Steps
1. [Ordered list of exactly what December needs to do next to resume work]

## Critical Context & Tracebacks
- [Exact terminal outputs, error messages, failing test tracebacks, or unexecuted plan steps needed to continue]

Keep each section concise. You MUST preserve exact file paths, function names, line numbers, and error logs.`

    const UPDATE_SUMMARY_PROMPT = `The messages above are NEW conversation messages that must be incorporated into the existing memory summary provided below:

<previous-summary>
${previousSummaryText}
</previous-summary>

Update the structured summary with the new information. 
RULES:
- PRESERVE all existing information, constraints, and goals from the previous summary.
- ADD new progress, decisions, file state, and critical context.
- UPDATE the Progress section: move items from "In Progress" to "Done" as they are completed.
- UPDATE "File & Code State": list all modified/created files and active symbols/line numbers.
- UPDATE "Next Steps" based strictly on the current state of the code.
- If a blocker was resolved, remove it from the "Blocked" list.
- PRESERVE exact file paths, function names, line numbers, and error messages.

Use this EXACT format:

## Goal
[What is the user trying to accomplish? List multiple items if applicable.]

## Constraints & Preferences
- [Any rules, constraints, or preferences mentioned by the user]
- [Or "(none)" if none were mentioned]

## Progress
### Done
- [x] [Completed tasks, created files, or finalized changes]

### In Progress
- [ ] [The exact work that is currently underway]

### Blocked
- [Issues preventing progress, failing tests, or missing API keys]

## File & Code State
- **Modified/Created Files**: [Exact absolute file paths touched or created]
- **Active Symbols & Line References**: [Key classes, functions, interfaces, or line ranges under active work]

## Key Decisions & Architecture
- **[Decision]**: [Brief rationale on architectural or code choices]

## Next Steps
1. [Ordered list of exactly what December needs to do next to resume work]

## Critical Context & Tracebacks
- [Exact terminal outputs, error messages, failing test tracebacks, or unexecuted plan steps needed to continue]

Keep each section concise. You MUST preserve exact file paths, function names, line numbers, and error logs.`

    const focus = options?.focus?.trim()
    const focusPrompt = focus
        ? `\n\nThe user asked this summary to focus on: ${focus}\nKeep every detail about it in full, and shorten the rest.`
        : ''
    const userPrompt = `${historyText}\n\n${hasPreviousSummary ? UPDATE_SUMMARY_PROMPT : INITIAL_SUMMARY_PROMPT}${focusPrompt}`

    const compactionMessages: Message[] = [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
    ]
    let summary = ''

    options?.onStatus?.('Compacting memory...')
    const stream = llm.stream(compactionMessages as any, undefined, undefined, modelOptions, signal)
    for await (const chunk of stream) {
        if (signal?.aborted) throw new Error('Aborted')
        if (chunk.type === 'text') {
            summary += chunk.text
        } else if (chunk.type === 'usage') {
            options?.onUsage?.(chunk)
        }
    }

    let finalSummary = summary.trim()
    const xmlManifests = formatFileManifestsXml(fileManifests)
    if (xmlManifests) {
        if (!finalSummary.includes('<read-files>') && fileManifests.readFiles.length > 0) {
            finalSummary += `\n\n<read-files>\n${fileManifests.readFiles.join('\n')}\n</read-files>`
        }
        if (!finalSummary.includes('<modified-files>') && fileManifests.modifiedFiles.length > 0) {
            finalSummary += `\n\n<modified-files>\n${fileManifests.modifiedFiles.join('\n')}\n</modified-files>`
        }
    }

    const summaryMessage: Message = {
        role: 'system',
        content: `[COMPACTED HISTORY SUMMARY]\n${finalSummary}`,
    }

    return systemPrompt
        ? [systemPrompt, summaryMessage, ...recentHistory]
        : [summaryMessage, ...recentHistory]
}
