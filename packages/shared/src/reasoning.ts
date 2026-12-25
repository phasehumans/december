import { OFFICIAL_MODEL_RATES } from './usage-rates'

/**
 * How much the model reasons for a run. The user picks it in the prompt box, next to the
 * model. Each provider maps it to its own setting (Anthropic effort, OpenAI reasoning
 * effort, Gemini thinking level or budget). `off` is used only inside the agent (titles, side
 * questions); the prompt box never offers it.
 */
export type ReasoningLevel = 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** the levels the prompt box can offer, lowest first */
export const REASONING_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export type PickableReasoningLevel = (typeof REASONING_LEVELS)[number]

export const REASONING_LABELS: Record<PickableReasoningLevel, string> = {
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'Extra high',
    max: 'Max',
}

/** the level of a new session (Opus 5.5 · Medium) */
export const DEFAULT_REASONING_LEVEL: PickableReasoningLevel = 'medium'

const ALL_LEVELS: readonly string[] = ['off', ...REASONING_LEVELS]

/** a saved or sent level. the old speeds read as levels: fast is low, deep is high */
export const normalizeReasoningLevel = (value: unknown): ReasoningLevel | undefined => {
    if (value === 'fast') return 'low'
    if (value === 'deep') return 'high'
    return typeof value === 'string' && ALL_LEVELS.includes(value)
        ? (value as ReasoningLevel)
        : undefined
}

export const isPickableReasoningLevel = (value: unknown): value is PickableReasoningLevel =>
    typeof value === 'string' && (REASONING_LEVELS as readonly string[]).includes(value)

const stripPrefix = (model: string) => (model.split('/').pop() || model).toLowerCase()

/** the version of a current Claude model id (claude-opus-4-6 is 4.6), or null */
const claudeVersion = (id: string): number | null => {
    const match = id.match(
        /^claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)(?:[-.](\d))?(?:$|[-@])/
    )
    if (!match) return null
    return Number(match[1]) + (match[2] ? Number(match[2]) / 10 : 0)
}

// families with a reasoning control, for the providers other than Anthropic
// the models of other providers whose level the agent sends (supportsModelThinking in
// @december/providers). a model with a fixed reasoning (r1, qwq) has no level to pick
const REASONING_MODEL =
    /(^o\d|gpt-5|gpt-oss|gemini-(?:2\.5|[3-9]|\d{2}|helium)|thinking|deepseek-v4|glm-5)/

/**
 * The levels a model takes, lowest first. Empty for a model with no reasoning control:
 * the prompt box then shows no level.
 */
export const reasoningLevelsFor = (data: {
    provider?: string
    model?: string
    /** the levels the provider's own model list states. They win over the name rules below */
    levels?: readonly string[] | null
}): PickableReasoningLevel[] => {
    const { model, levels } = data
    if (Array.isArray(levels)) return REASONING_LEVELS.filter((l) => levels.includes(l))
    if (!model) return []
    const id = stripPrefix(model)

    if (id.startsWith('claude')) {
        // Claude 3.5, 3 Opus, 3 Haiku and older have no thinking
        if (/claude-(?:3-5|3\.5|3-opus|3-haiku|3-sonnet|2|instant)/.test(id)) return []
        const version = claudeVersion(id)
        // adaptive thinking with effort: 4.7 and later take all five, 4.6 has no extra high
        if (version !== null && version >= 4.7) return [...REASONING_LEVELS]
        if (version !== null && version >= 4.6) return ['low', 'medium', 'high', 'max']
        // older models think with a token budget
        return ['low', 'medium', 'high']
    }

    return REASONING_MODEL.test(id) ? ['low', 'medium', 'high'] : []
}

/**
 * A level the model can take: the picked one when it has it, else the nearest one below,
 * else the nearest one above. undefined for a model with no levels.
 */
export const fitReasoningLevel = (
    levels: readonly PickableReasoningLevel[],
    level: ReasoningLevel | undefined
): PickableReasoningLevel | undefined => {
    if (levels.length === 0) return undefined
    const wanted = isPickableReasoningLevel(level) ? level : DEFAULT_REASONING_LEVEL
    if (levels.includes(wanted)) return wanted
    const rank = REASONING_LEVELS.indexOf(wanted)
    const below = levels.filter((l) => REASONING_LEVELS.indexOf(l) < rank)
    if (below.length > 0) return below[below.length - 1]
    return levels[0]
}

/**
 * The level of a session whose user picked none. Medium where the model has levels: it is
 * what Claude Code runs the Claude 5 models at, and the API default of OpenAI's reasoning
 * models. 'low' for a model with no levels (the agent then sends no reasoning setting).
 * The terminal used to start at low for every model, one level under the other agents.
 */
export const defaultReasoningLevelFor = (
    model?: string | null,
    levels?: readonly string[] | null
): ReasoningLevel =>
    fitReasoningLevel(
        reasoningLevelsFor({ model: model || undefined, levels }),
        DEFAULT_REASONING_LEVEL
    ) ?? 'low'

/**
 * The levels a provider's model list states, as December's levels, lowest first. Providers
 * name them `reasoning_effort` values: low, medium, high, xhigh, max (and none or minimal,
 * which are not levels a user picks). undefined when the list states nothing, so the name
 * rules of reasoningLevelsFor still apply.
 */
export const readReasoningLevels = (values: unknown): PickableReasoningLevel[] | undefined => {
    if (!Array.isArray(values)) return undefined
    const stated = values
        .filter((v): v is string => typeof v === 'string')
        .map((v) => v.toLowerCase())
    return REASONING_LEVELS.filter((l) => stated.includes(l))
}

/** a model December credits pay for. December credits run on Anthropic only */
export interface WalletModel {
    id: string
    label: string
}

/** the models the prompt box lists on December credits, the default first */
export const WALLET_MODELS: readonly WalletModel[] = [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
    { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
]

export const DEFAULT_WALLET_MODEL = 'claude-opus-5-5'

/** the model for small calls on December credits: search, /commands, smart search */
export const WALLET_HELPER_MODEL = 'claude-haiku-5-5'

/** the provider of every December credits call */
export const WALLET_PROVIDER = 'anthropic'

/**
 * The model a December credits call uses. No model, `auto` and `december-auto` take the
 * default. A wallet model, or another Claude id with a known price (the cli may ask for
 * one), is kept. null for a model of another provider or one with no price: the wallet
 * never runs it.
 */
export const resolveWalletModel = (model: string | undefined | null): string | null => {
    const raw = (model || '').trim()
    if (!raw || raw === 'auto' || raw === 'december-auto') return DEFAULT_WALLET_MODEL
    const id = stripPrefix(raw)
    if (WALLET_MODELS.some((m) => m.id === id)) return id
    if (id.startsWith('claude') && OFFICIAL_MODEL_RATES[id]) return id
    return null
}

/** why a December credits call refuses a model: credits run Claude only */
export const walletModelRefusal = (model: string): string =>
    `December credits run Claude models only, and "${model.trim()}" is not one of them. Pick a Claude model, or add your own key for other providers.`

export const walletModelLabel = (model: string): string =>
    WALLET_MODELS.find((m) => m.id === model)?.label || model
