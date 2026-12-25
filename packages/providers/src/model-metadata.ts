import { readReasoningLevels } from '@december/shared'

import metadata from './model-metadata.json'
import { MODEL_CATALOG } from './models.ts'

import type { PickableReasoningLevel } from '@december/shared'

/**
 * Model details from models.dev (bundled with each release, and built again each day by scripts/sync-model-metadata.ts).
 * Which models exist comes from the user's own key (D1); this only fills in what a provider's
 * model list does not say: a proper name, the context window, tools, reasoning, deprecation.
 */
export interface ModelDetails {
    name?: string
    contextWindow?: number
    /** undefined when models.dev does not say */
    tools?: boolean
    reasoning?: boolean
    deprecated?: boolean
    /** the model reads images (models.dev modalities.input) */
    imageInput?: boolean
    /** the day the model came out (yyyy-mm-dd) */
    added?: string
    /** the reasoning levels the model takes, when models.dev lists them */
    levels?: PickableReasoningLevel[]
}

/** flag bits, see FLAG in scripts/sync-model-metadata.ts */
const TOOLS_YES = 1
const TOOLS_NO = 2
const REASONING = 4
const DEPRECATED = 8
const IMAGE_INPUT = 16

/** bits of the reasoning levels in an entry, see LEVEL_BIT in scripts/sync-model-metadata.ts */
const LEVEL_BITS: ReadonlyArray<[number, PickableReasoningLevel]> = [
    [1, 'low'],
    [2, 'medium'],
    [4, 'high'],
    [8, 'xhigh'],
    [16, 'max'],
]

/** [name, context window, flags, release day, reasoning levels]: the last two are optional */
type Entry = [string, number, number, string?, (number | string)?]
type Providers = Record<string, Record<string, Entry>>

/** the details this release ships with */
const BUNDLED = metadata as unknown as { generated?: string; providers: Providers }
let PROVIDERS: Providers = BUNDLED.providers
let GENERATED: string = BUNDLED.generated || ''

/** how many providers the details of this release have */
export const bundledProviderCount = (): number => Object.keys(BUNDLED.providers).length

/** the day the model details in use were built (yyyy-mm-dd) */
export const modelDetailsDate = (): string => GENERATED

/** true for a file with the shape of the model details: providers of model entries */
export function isModelDetailsFile(value: unknown): value is {
    generated: string
    providers: Providers
} {
    if (!value || typeof value !== 'object') return false
    const file = value as { generated?: unknown; providers?: unknown }
    if (typeof file.generated !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(file.generated)) {
        return false
    }
    if (!file.providers || typeof file.providers !== 'object') return false
    const providers = Object.values(file.providers as Record<string, unknown>)
    if (providers.length === 0) return false
    return providers.every(
        (entries) =>
            entries &&
            typeof entries === 'object' &&
            Object.values(entries as Record<string, unknown>).every(
                (entry) =>
                    Array.isArray(entry) &&
                    typeof entry[0] === 'string' &&
                    typeof entry[1] === 'number' &&
                    typeof entry[2] === 'number'
            )
    )
}

/**
 * Takes newer model details (the daily file) in place of the bundled ones. A file with a
 * wrong shape, or one older than the details in use, is refused: the result says which.
 * A provider the newer file does not have keeps its bundled entries.
 */
export function applyModelDetails(file: unknown): 'used' | 'bad_shape' | 'not_newer' {
    if (!isModelDetailsFile(file)) return 'bad_shape'
    if (file.generated <= GENERATED) return 'not_newer'
    PROVIDERS = { ...BUNDLED.providers, ...file.providers }
    GENERATED = file.generated
    return 'used'
}

/** back to the details this release ships with (tests) */
export function resetModelDetails(): void {
    PROVIDERS = BUNDLED.providers
    GENERATED = BUNDLED.generated || ''
}

/** december provider ids whose metadata is filed under another id */
const METADATA_ALIASES: Record<string, string> = {
    gemini: 'antigravity',
    claude: 'anthropic',
    chatgpt: 'codex',
    github: 'copilot',
    github_copilot: 'copilot',
    siliconcloud: 'siliconflow',
    'siliconflow-cn': 'siliconflow',
    'kimi-code': 'kimi',
    'kimi-code-plan': 'kimi',
}

function providerEntries(provider: string): Record<string, Entry> | undefined {
    const normalized = (provider || '').toLowerCase().trim()
    return (
        PROVIDERS[normalized] ||
        PROVIDERS[METADATA_ALIASES[normalized] || ''] ||
        PROVIDERS[MODEL_CATALOG.aliases[normalized] || '']
    )
}

/** the model ids the details hold for a provider */
export function listModelDetailIds(provider: string): string[] {
    return Object.keys(providerEntries(provider) || {})
}

export function getModelDetails(provider: string, model: string): ModelDetails | undefined {
    const entries = providerEntries(provider)
    if (!entries || !model) return undefined
    const id = model.toLowerCase().trim()
    const entry = entries[id] || entries[id.replace(/^models\//, '')]
    if (!entry) return undefined
    const [name, context, flags, added, levels] = entry
    return {
        name: name || undefined,
        contextWindow: context > 0 ? context : undefined,
        tools: flags & TOOLS_YES ? true : flags & TOOLS_NO ? false : undefined,
        reasoning: Boolean(flags & REASONING),
        deprecated: Boolean(flags & DEPRECATED),
        imageInput: Boolean(flags & IMAGE_INPUT),
        added: added || undefined,
        levels:
            typeof levels === 'number' && levels > 0
                ? LEVEL_BITS.filter(([bit]) => levels & bit).map(([, level]) => level)
                : typeof levels === 'string' && levels
                  ? readReasoningLevels(levels.split(','))
                  : undefined,
    }
}

/** families that read images, for an id the bundled list does not have (models.dev drops old ids) */
const IMAGE_FAMILY = /^(claude-|gemini-|gpt-4o|gpt-4\.1|gpt-5)/

/**
 * true when the model reads images, so a tool can send it screenshots. `model` may carry a
 * provider prefix ("anthropic/claude-sonnet-5-5"). With a provider, that provider's entry
 * decides; else any provider listing the id with image input. An id no provider lists reads
 * images only when it is of a family that does (IMAGE_FAMILY).
 */
export function modelReadsImages(model: string, provider?: string): boolean {
    if (!model) return false
    const id = model
        .toLowerCase()
        .trim()
        .replace(/^models\//, '')
    const bare = id.split('/').pop() || id
    if (provider) {
        const entries = providerEntries(provider)
        const entry = entries?.[id] || entries?.[bare]
        if (entry) return Boolean(entry[2] & IMAGE_INPUT)
    }
    let listed = false
    for (const entries of Object.values(PROVIDERS)) {
        for (const candidate of [id, bare]) {
            const entry = entries[candidate]
            if (!entry) continue
            if (entry[2] & IMAGE_INPUT) return true
            listed = true
        }
    }
    return listed ? false : IMAGE_FAMILY.test(bare)
}

/**
 * Hosts that state a window larger than the model's own (poe: 1065535 for gemini-2.5-pro).
 * Their window counts when the provider is known, not when it is unknown.
 */
const OWN_WINDOW_HOSTS = new Set(['poe'])

/**
 * The context window models.dev gives for this id when the provider is unknown: the largest
 * any provider lists, since a request that is too long is compacted and sent again.
 */
export function findMetadataContextWindow(model: string): number | undefined {
    if (!model) return undefined
    const id = model.toLowerCase().trim()
    let largest = 0
    for (const [provider, entries] of Object.entries(PROVIDERS)) {
        if (OWN_WINDOW_HOSTS.has(provider)) continue
        const entry = entries[id]
        if (entry && entry[1] > largest) largest = entry[1]
    }
    return largest || undefined
}

/**
 * The name models.dev gives for this id when the provider is unknown (a usage row keeps only
 * the model id): "Claude Sonnet 5.5" for `claude-sonnet-5-5` or `anthropic/claude-sonnet-5-5`.
 * An id no provider lists gets a name from its own words when it is of a known family
 * (nameFromModelId), else undefined.
 */
export function findMetadataModelName(model: string): string | undefined {
    if (!model) return undefined
    const id = model.toLowerCase().trim()
    const ids = [id, id.replace(/^models\//, ''), id.split('/').pop() || id]
    for (const candidate of ids) {
        for (const entries of Object.values(PROVIDERS)) {
            const name = entries[candidate]?.[0]
            // models.dev marks an alias id with "(latest)": a usage row does not need it
            if (name) return name.replace(/\s*\(latest\)$/i, '')
        }
    }
    return nameFromModelId(ids[ids.length - 1]!)
}

/** model families whose ids read as their names: claude-sonnet-4-5 is "Claude Sonnet 4.5" */
const NAMED_FAMILY = /^(claude|gpt|gemini|grok|llama|mistral|deepseek|qwen|kimi|glm|o\d)\b/
const UPPER_WORDS = new Set(['gpt', 'glm', 'oss'])

/**
 * A name for an id of a known family that the bundled list no longer has (models.dev drops old
 * ids): words get a capital, version numbers are joined with a dot, a date at the end goes.
 */
function nameFromModelId(id: string): string | undefined {
    if (!NAMED_FAMILY.test(id)) return undefined
    const parts = id
        .replace(/-\d{8}$/, '')
        .split('-')
        .filter(Boolean)
    const words: string[] = []
    for (const part of parts) {
        const previous = words[words.length - 1]
        if (/^\d{1,2}$/.test(part) && previous && /\d$/.test(previous)) {
            words[words.length - 1] = `${previous}.${part}`
        } else if (/^\d/.test(part) && previous === 'GPT') {
            words[words.length - 1] = `GPT-${part}`
        } else {
            words.push(
                UPPER_WORDS.has(part) ? part.toUpperCase() : part[0]!.toUpperCase() + part.slice(1)
            )
        }
    }
    return words.join(' ')
}
