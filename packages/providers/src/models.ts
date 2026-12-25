import { DEFAULT_WALLET_MODEL, WALLET_MODELS, reasoningLevelsFor } from '@december/shared'

import catalogData from './model-catalog.json' with { type: 'json' }

import type {
    LLMProvider,
    Message,
    ProviderTool,
    ProviderStreamChunk,
    ModelCatalog,
} from './types.ts'

export const MODEL_CATALOG: ModelCatalog = catalogData as ModelCatalog

// an id several providers serve keeps the largest window: a request that is too long is
// compacted and sent again, while a window that is too small compacts far too early
const catalogWindows: Record<string, number> = {}
for (const p of Object.values(MODEL_CATALOG.providers)) {
    for (const m of p.models) {
        if (m.id && typeof m.contextWindow === 'number') {
            catalogWindows[m.id] = Math.max(catalogWindows[m.id] ?? 0, m.contextWindow)
        }
    }
}

/** Context windows from the catalog, by model id. Other sources: see resolveContextWindow. */
export const MODEL_CONTEXT_WINDOWS: Record<string, number> = { ...catalogWindows }

/** The context window assumed when nothing says what a model's window is. */
export const DEFAULT_CONTEXT_WINDOW = 500_000

/** the id in lower case, with no provider prefix */
const bareModelId = (model: string): string => {
    let lower = model.toLowerCase().replace(/\s+/g, '-')
    if (lower.startsWith('openai/')) {
        lower = lower.slice('openai/'.length)
    }
    if (lower.startsWith('anthropic/')) {
        lower = lower.slice('anthropic/'.length)
    }
    if (lower.startsWith('google/')) {
        lower = lower.slice('google/'.length)
    }
    if (lower.startsWith('deepseek/')) {
        lower = lower.slice('deepseek/'.length)
    }
    return lower
}

/**
 * True for a model that is known to answer without thinking first. A model no rule knows is
 * not one: supportsModelThinking is false for it too, but nobody knows that it does not think.
 */
export function isNonThinkingModel(model?: string): boolean {
    if (!model) return false
    const lower = bareModelId(model)

    if (lower.startsWith('claude')) {
        return reasoningLevelsFor({ provider: 'anthropic', model: lower }).length === 0
    }

    if (
        lower.includes('claude-3-5') ||
        lower.includes('claude-3.5') ||
        lower.includes('claude-3-opus') ||
        lower.includes('claude-3-haiku') ||
        lower.includes('claude-2')
    ) {
        return true
    }

    if (
        lower === 'gpt-4o' ||
        lower === 'gpt-4o-mini' ||
        lower.startsWith('gpt-4o') ||
        lower.startsWith('gpt-4') ||
        lower.startsWith('gpt-3.5')
    ) {
        return true
    }

    if (
        lower.includes('gemini-1.5') ||
        lower.includes('gemini-1.0') ||
        lower === 'gemini-pro' ||
        lower === 'gemini-flash' ||
        (lower.includes('gemini-2.0-flash') && !lower.includes('thinking'))
    ) {
        return true
    }

    if (
        lower.includes('llama') ||
        lower.includes('mistral') ||
        lower.includes('codestral') ||
        lower.includes('ministral') ||
        lower.includes('magistral') ||
        lower.includes('devstral') ||
        lower.includes('sarvam') ||
        lower.includes('minimax') ||
        lower.includes('gemma') ||
        lower.includes('command-r')
    ) {
        if (
            !lower.includes('thinking') &&
            !lower.includes('reasoning') &&
            !lower.includes('reasoner')
        ) {
            return true
        }
    }

    return false
}

export function supportsModelThinking(model?: string): boolean {
    if (!model || isNonThinkingModel(model)) return false
    const lower = bareModelId(model)

    // Claude and Gemini: the levels of the model, the same list the prompt box shows
    if (lower.startsWith('claude')) return true
    if (lower.includes('gemini')) {
        return (
            reasoningLevelsFor({ model: lower }).length > 0 ||
            /^gemini-(flash|pro)(-lite)?-latest$/.test(lower)
        )
    }

    // Known thinking / reasoning models. GPT-5 and gpt-oss take a reasoning effort
    if (lower.startsWith('gpt-5') || lower.startsWith('gpt-oss')) {
        return true
    }

    if (
        lower.startsWith('o1') ||
        lower.startsWith('o3') ||
        lower.startsWith('o4') ||
        lower.includes('/o1') ||
        lower.includes('/o3') ||
        lower.includes('/o4')
    ) {
        return true
    }

    if (
        lower.includes('claude-3-7') ||
        lower.includes('claude-3.7') ||
        lower.includes('claude-4') ||
        lower.includes('claude-opus-4') ||
        lower.includes('claude-sonnet-4') ||
        lower.includes('claude-haiku-4') ||
        lower.includes('claude-5') ||
        lower.includes('claude-fable-5') ||
        lower.includes('sonnet-5') ||
        lower.includes('opus-5')
    ) {
        return true
    }

    if (
        lower.includes('deepseek-reasoner') ||
        lower.includes('deepseek-r1') ||
        lower.includes('r1-1776') ||
        lower.includes('deepseek-v4')
    ) {
        return true
    }

    if (
        lower.includes('glm-5') ||
        lower.includes('glm5') ||
        lower.includes('abliterated-model-large-v2')
    ) {
        return true
    }

    if (lower.includes('qwq')) {
        return true
    }

    if (lower.includes('thinking') || lower.includes('reasoning') || lower.includes('reasoner')) {
        return true
    }

    return false
}

export function isFixedReasoningModel(model?: string): boolean {
    if (!model) return false
    const lower = model.toLowerCase().replace(/\s+/g, '-')
    return (
        lower.includes('deepseek-reasoner') ||
        lower.includes('deepseek-r1') ||
        lower.includes('r1-1776') ||
        lower.includes('qwq')
    )
}

export function getReasoningSupportType(
    model?: string,
    baseURL?: string
): 'controllable' | 'fixed' | 'none' {
    if (!model) return 'none'
    if (!supportsModelThinking(model)) return 'none'
    if (isFixedReasoningModel(model)) return 'fixed'
    if (
        baseURL &&
        (baseURL.includes('deepseek.com') ||
            baseURL.includes('groq.com') ||
            baseURL.includes('mistral.ai') ||
            baseURL.includes('together.xyz') ||
            baseURL.includes('hyperbolic.xyz') ||
            baseURL.includes('hyperbolic.ai'))
    ) {
        return 'none'
    }
    return 'controllable'
}

export interface ProviderConfig<T> {
    id: string
    name: string
    baseUrl?: string
    auth?: Record<string, string>
    models: any[]
    api: T
}

export function createProvider<T>(
    config: ProviderConfig<T>,
    streamImpl: (
        messages: Message[],
        tools?: ProviderTool[],
        systemPrompt?: string,
        modelOptions?: Record<string, any>,
        signal?: AbortSignal
    ) => AsyncGenerator<ProviderStreamChunk, void, unknown>
): LLMProvider {
    return {
        id: config.id,
        api: config.api,
        stream: streamImpl,
    }
}

/**
 * D5 without a live list: the catalog default, else the first catalog model,
 * never one of `exclude` (the model that just failed). The cli refines this with the live list.
 */
export function pickCatalogModel(provider?: string, exclude: string[] = []): string | undefined {
    const normalized = (provider || '').toLowerCase().trim()
    const excluded = new Set(exclude.map((m) => m.toLowerCase().trim()))
    if (normalized === 'december' || normalized === 'december_proxy') {
        // December credits run their own models, the default first
        return WALLET_MODELS.find((m) => !excluded.has(m.id))?.id
    }
    const canonical = MODEL_CATALOG.aliases[normalized] || normalized
    const entry = MODEL_CATALOG.providers[canonical]
    const candidates = [entry?.defaultModel, ...(entry?.models || []).map((m) => m?.id)]
    return candidates.find((id) => id && !excluded.has(id.toLowerCase()))
}

export function getDefaultModelForProvider(provider?: string): string {
    const normalized = (provider || '').toLowerCase().trim()
    if (normalized === 'december' || normalized === 'december_proxy') {
        return DEFAULT_WALLET_MODEL
    }
    const canonical = MODEL_CATALOG.aliases[normalized] || normalized
    const entry = MODEL_CATALOG.providers[canonical]
    if (entry && entry.defaultModel) {
        return entry.defaultModel
    }
    if (entry && Array.isArray(entry.models) && entry.models.length > 0 && entry.models[0]) {
        return entry.models[0].id
    }
    return 'gemini-3.8-flash'
}
