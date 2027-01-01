import { supportsModelThinking } from '@december/providers'
import {
    defaultReasoningLevelFor,
    fitReasoningLevel,
    normalizeReasoningLevel,
    readReasoningLevels,
} from '@december/shared'

import { trimToolSchema } from './schema-trimmer'
import { toolImagesForModel } from './tool-images'

import type { Agent } from '../agent'
import type { CompactionOptions, ProviderMessages } from './compaction'
import type { AgentMessage, PickableReasoningLevel, ReasoningLevel } from '@december/shared'

export type ThinkingLevel = ReasoningLevel

export const READ_ONLY_TOOLS = new Set([
    // Only updates the checklist shown to the user, so it needs no snapshot and works in /plan
    'update_plan',
    'read_file',
    'read',
    'ls',
    'list_dir',
    'find_files',
    'grep_search',
    'web_search',
    'web_fetch',
    'browser',
    'ask_question',
    // shows an image file of the sandbox to the model (cloud runs, U1-A)
    'view_image',
])

/** the reasoning levels the provider lists for the model of the session, when it lists any */
export function statedReasoningLevels(agent: Agent): PickableReasoningLevel[] | undefined {
    return readReasoningLevels(
        (agent.modelOptions as { reasoningLevels?: unknown } | undefined)?.reasoningLevels
    )
}

/** Applies the per-call limits (model support, thinking turned off) to the turn's level */
export function resolveThinkingLevel(agent: Agent, turnLevel: ThinkingLevel): ThinkingLevel {
    if (agent.thinkingLevel === 'off' || turnLevel === 'off') return 'off'
    // the provider's own list of levels wins over the name of the model: the level the
    // user picked goes out as it is, or as the nearest level the model has
    const stated = statedReasoningLevels(agent)
    if (stated) return fitReasoningLevel(stated, turnLevel) ?? 'off'
    const modelName = (agent.modelOptions as any)?.model
    const modelSupportsThinking = modelName ? supportsModelThinking(modelName) : true
    return modelSupportsThinking ? turnLevel : 'off'
}

export function getAdaptiveThinkingLevel(
    messages: AgentMessage[],
    configuredLevel?: string,
    model?: string,
    /** the levels the provider lists for the model, when it lists any */
    levels?: readonly string[] | null
): ThinkingLevel {
    const userMsgs = messages.filter((m) => m.role === 'user' && !m.isUI)
    if (userMsgs.length === 0) return 'off'
    const lastUserMsg = userMsgs[userMsgs.length - 1]
    if (!lastUserMsg || typeof lastUserMsg.content !== 'string') return 'off'

    const text = lastUserMsg.content.trim()
    if (!text) return 'off'

    // a message that starts with "/" (a skill, a file path) keeps the level too: another
    // level gives a weaker answer and reads the whole conversation again at full price.
    // the level the user picked; the old cli speeds read as levels (fast is low, deep
    // is high). no level runs at the default of the model (medium where it has levels)
    return normalizeReasoningLevel(configuredLevel) ?? defaultReasoningLevelFor(model, levels)
}

export interface ModelRequestOptions {
    readOnly?: boolean
    /** the level of the running turn; without it, the level of the last user message */
    turnThinkingLevel?: ThinkingLevel
}

const requestLevel = (agent: Agent, options?: ModelRequestOptions): ThinkingLevel =>
    resolveThinkingLevel(
        agent,
        options?.turnThinkingLevel ??
            getAdaptiveThinkingLevel(
                agent.messages,
                agent.thinkingLevel,
                (agent.modelOptions as { model?: string } | undefined)?.model,
                statedReasoningLevels(agent)
            )
    )

/** another model, level or tool list has a prompt cache of its own */
export const promptCacheKey = (agent: Agent, options?: ModelRequestOptions): string =>
    [
        agent.llm?.id,
        agent.modelOptions?.model,
        requestLevel(agent, options),
        options?.readOnly ? 'read-only' : agent.tools.size,
    ].join('|')

/**
 * One model call of the conversation as it is now: the messages, the tools and the options.
 * The summary of a long conversation uses it too, so that its start is the same text the
 * provider already has in its prompt cache.
 */
export function buildModelRequest(agent: Agent, options?: ModelRequestOptions) {
    // In read-only mode, restrict to read-only tools. Otherwise provide all tools.
    const activeTools = options?.readOnly
        ? Array.from(agent.tools.values()).filter((t) => READ_ONLY_TOOLS.has(t.name))
        : Array.from(agent.tools.values())

    // Breakpoint 2: Tools definition array (last tool marked for caching)
    const toolsArray = activeTools.map((t, idx) => ({
        name: t.name,
        description: t.description ? t.description.replace(/\s+/g, ' ').trim() : '',
        inputSchema: trimToolSchema(t.inputSchema),
        ...(idx === activeTools.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}),
    }))

    // a model without image input reads a note in place of each screenshot
    const providerMessages = toolImagesForModel(
        agent.convertToLlm(agent.messages),
        agent.modelOptions?.model,
        agent.llm?.id
    ) as any

    // Strip redundant root system message from dialogue history when agent.systemPrompt is passed explicitly
    const dialogueMessages =
        agent.systemPrompt &&
        Array.isArray(providerMessages) &&
        providerMessages[0]?.role === 'system' &&
        providerMessages[0]?.content === agent.systemPrompt
            ? providerMessages.slice(1)
            : providerMessages

    // Breakpoint 3: Last user message in conversation history marked for caching
    if (Array.isArray(dialogueMessages)) {
        let lastUserIdx = -1
        for (let i = dialogueMessages.length - 1; i >= 0; i--) {
            if (dialogueMessages[i]?.role === 'user') {
                lastUserIdx = i
                break
            }
        }
        if (lastUserIdx !== -1 && dialogueMessages[lastUserIdx]) {
            ;(dialogueMessages[lastUserIdx] as any).cache_control = {
                type: 'ephemeral',
            }
        }
    }

    const level = requestLevel(agent, options)
    const modelOptions: Record<string, any> = {
        ...agent.modelOptions,
        thinkingLevel: level,
        // OpenAI's Responses API takes it as the prompt cache key, so the steps
        // of one session reach the same cache. 'default' is no session
        ...(agent.sessionId && agent.sessionId !== 'default' ? { sessionId: agent.sessionId } : {}),
        // December credits group a terminal session's usage under its title (G4-A)
        ...(agent.sessionTitle ? { sessionTitle: agent.sessionTitle } : {}),
        ...(agent.promptCacheTtl === '1h' ? { cacheTtl: '1h' } : {}),
    }

    return {
        messages: dialogueMessages as ProviderMessages,
        tools: toolsArray,
        systemPrompt: agent.systemPrompt,
        modelOptions,
        level,
    }
}

/** the providers whose every request is marked for the prompt cache (credits run on Claude) */
export const PROMPT_CACHE_PROVIDERS = new Set(['anthropic', 'december'])

/** a cache entry is not relied on in its last moments: the time runs from the request start */
const PROMPT_CACHE_LIVE_MS = { '5m': 4.5 * 60_000, '1h': 55 * 60_000 } as const

/**
 * The conversation's next request with an instruction at its end, for the summary call, or
 * undefined when the provider no longer has the conversation in its cache. A cold request
 * would write the whole conversation to the cache only to read it once.
 */
export function cachedSummaryRequest(
    agent: Agent,
    options?: ModelRequestOptions
): CompactionOptions['cachedRequest'] {
    const cache = agent.promptCache
    if (!cache) return undefined
    if (Date.now() - cache.at >= PROMPT_CACHE_LIVE_MS[agent.promptCacheTtl ?? '5m']) {
        return undefined
    }
    if (cache.key && cache.key !== promptCacheKey(agent, options)) return undefined
    return (instruction) => {
        const { messages, tools, systemPrompt, modelOptions } = buildModelRequest(agent, options)
        return {
            messages: [...messages, { role: 'user', content: instruction }],
            tools,
            systemPrompt,
            modelOptions,
        }
    }
}
