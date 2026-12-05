import { findMetadataContextWindow, getModelDetails } from './model-metadata.ts'
import { DEFAULT_CONTEXT_WINDOW, MODEL_CATALOG, MODEL_CONTEXT_WINDOWS } from './models.ts'

export { DEFAULT_CONTEXT_WINDOW } from './models.ts'

/** Windows a provider stated in an error ("maximum context length is 131072"), by provider and model. */
const learnedWindows = new Map<string, number>()

const learnedKey = (provider: string | undefined, model: string) =>
    `${(provider || '').toLowerCase().trim()}|${model.toLowerCase().trim()}`

/** Called when a provider states a window, so the host can keep it (the cli saves it to disk). */
let learnedListener: ((learned: Record<string, number>) => void) | undefined

/** Saves the window a provider stated for a model, and tells the host. */
export function rememberContextWindow(
    provider: string | undefined,
    model: string,
    window: number
): void {
    if (!model || !Number.isFinite(window) || window <= 0) return
    learnedWindows.set(learnedKey(provider, model), Math.floor(window))
    learnedListener?.(learnedContextWindows())
}

/** The windows providers stated, keyed `provider|model` (provider may be empty). */
export function learnedContextWindows(): Record<string, number> {
    return Object.fromEntries(learnedWindows)
}

/** Loads windows saved by an earlier run, e.g. from the cli's file. */
export function loadLearnedContextWindows(saved: Record<string, number>): void {
    for (const [key, window] of Object.entries(saved || {})) {
        if (key.includes('|') && typeof window === 'number' && window > 0) {
            learnedWindows.set(key.toLowerCase(), Math.floor(window))
        }
    }
}

/** Sets the function told about each new window, or clears it. */
export function onContextWindowLearned(listener?: (learned: Record<string, number>) => void): void {
    learnedListener = listener
}

/** Clears the saved windows (for tests). */
export function forgetContextWindows(): void {
    learnedWindows.clear()
}

/**
 * The spellings to look a model id up under, most exact first: as given, lowercased, without a
 * `models/` or `vendor/` prefix, without a `:free`-style suffix, without `-latest` or a date.
 */
export function modelIdVariants(model: string): string[] {
    const variants: string[] = []
    const add = (value: string) => {
        const v = value.trim()
        if (v && !variants.includes(v)) variants.push(v)
    }
    const raw = (model || '').trim()
    if (!raw) return variants
    add(raw)
    let id = raw.toLowerCase()
    add(id)
    id = id.replace(/^models\//, '')
    add(id)
    if (id.includes('/')) {
        id = id.slice(id.lastIndexOf('/') + 1)
        add(id)
    }
    if (id.includes(':')) {
        id = id.slice(0, id.indexOf(':'))
        add(id)
    }
    if (id.endsWith('-latest')) {
        id = id.slice(0, -'-latest'.length)
        add(id)
    }
    const undated = id.replace(/[-@](\d{8}|\d{4}-\d{2}-\d{2})$/, '')
    add(undated)
    return variants
}

function catalogWindow(provider: string, id: string): number | undefined {
    const normalized = provider.toLowerCase().trim()
    const canonical = MODEL_CATALOG.aliases[normalized] || normalized
    const hit = MODEL_CATALOG.providers[canonical]?.models.find((m) => m.id.toLowerCase() === id)
    return hit?.contextWindow
}

export interface ResolveContextWindowInput {
    model: string
    /** the december provider id, e.g. `anthropic`, `openrouter`, `ollama` */
    provider?: string
    /** the window the provider's own model list gave, when the caller has read it */
    live?: number
}

/**
 * The context window for a model, from the best source that knows it:
 * a window the provider stated in an error, the provider's own model list, this provider's
 * catalog and models.dev entries, then any catalog or models.dev entry. Each lookup also tries
 * the id without prefixes, suffixes and dates. There are no guesses from the name: undefined
 * when unknown, and the caller uses DEFAULT_CONTEXT_WINDOW until a provider error says more.
 */
export function resolveContextWindow(input: ResolveContextWindowInput): number | undefined {
    const { model, provider, live } = input
    if (!model) return undefined

    const learned =
        learnedWindows.get(learnedKey(provider, model)) ?? learnedWindows.get(learnedKey('', model))
    if (learned) return learned
    if (live && live > 0) return live

    const variants = modelIdVariants(model)
    if (provider) {
        for (const id of variants) {
            const lower = id.toLowerCase()
            const fromCatalog = catalogWindow(provider, lower)
            if (fromCatalog) return fromCatalog
            const fromMetadata = getModelDetails(provider, lower)?.contextWindow
            if (fromMetadata) return fromMetadata
        }
    }
    for (const id of variants) {
        const known = MODEL_CONTEXT_WINDOWS[id] ?? findMetadataContextWindow(id)
        if (known) return known
    }
    return undefined
}

/** The context window for a model with no provider known, or 500k when nothing says. */
export function getModelContextWindow(model: string): number {
    return resolveContextWindow({ model }) ?? DEFAULT_CONTEXT_WINDOW
}

/** True when a provider error says the request was longer than the model's context window. */
export function isContextOverflowError(message: string): boolean {
    const msg = (message || '').toLowerCase()
    return (
        msg.includes('context_length_exceeded') ||
        msg.includes('context length exceeded') ||
        msg.includes('maximum context length') ||
        msg.includes('prompt is too long') ||
        msg.includes('input is too long') ||
        msg.includes('maximum prompt length') ||
        msg.includes('exceeds the context window') ||
        msg.includes('exceeds the available context size') ||
        msg.includes('exceeds the maximum number of tokens') ||
        msg.includes('too large for model with') ||
        msg.includes('reduce the length of the messages')
    )
}

/** The window a context overflow error states, e.g. "maximum context length is 131072 tokens". */
export function parseContextLimitFromError(message: string): number | undefined {
    const msg = (message || '').replace(/(\d),(?=\d{3})/g, '$1')
    const patterns = [
        /maximum context length is (\d+)/i,
        /(\d+) tokens > (\d+) maximum/i,
        /maximum number of tokens allowed \((\d+)\)/i,
        /with (\d+) maximum context length/i,
        /maximum prompt length is (\d+)/i,
        /context window of (\d+)/i,
        /context size \((\d+)/i,
    ]
    for (const pattern of patterns) {
        const match = msg.match(pattern)
        if (!match) continue
        const value = Number(match[match.length - 1])
        if (value >= 1_000 && value <= 20_000_000) return value
    }
    return undefined
}
