import { PROVIDER_REGISTRY, readModelDate, readReasoningLevels } from '@december/shared'

import { getModelDetails, listModelDetailIds } from './model-metadata.ts'
import { MODEL_CATALOG } from './models.ts'
import { azureBaseURL, parseAzureCredential } from './providers/azure.ts'
import { bedrockModelsURL, parseBedrockCredential } from './providers/bedrock.ts'
import { cloudflareBaseURL, parseCloudflareCredential } from './providers/cloudflare.ts'
import { COPILOT_CLIENT_HEADERS } from './providers/copilot.ts'
import { DYNAMIC_ENDPOINTS } from './providers/dynamic-registry.ts'
import { normalizeOllamaBaseUrl } from './providers/ollama.ts'
import { getVertexAccessToken, parseVertexCredential, vertexModelsURL } from './providers/vertex.ts'
import {
    IBM_IAM_TOKEN_URL,
    parseWatsonxCredential,
    WATSONX_DEFAULT_BASE_URL,
} from './providers/watsonx.ts'

import type { ModelRecord, PickableReasoningLevel } from '@december/shared'

/**
 * One place that decides how december asks a provider "which models can this key use?".
 * The URL comes from the same base url that chat requests use, so the key check and the
 * model list never talk to a different host than the agent does (see issue #619).
 */

/**
 * One model of a provider's list: the shared model record. `value` is the exact id the
 * provider lists, and December sends it unchanged.
 */
export type ModelOption = ModelRecord

export type ModelsParser =
    | 'openai'
    | 'google'
    | 'vertex'
    | 'anthropic'
    | 'antigravity'
    | 'copilot'
    | 'openrouter'
    | 'watsonx'
    | 'bedrock'
    | 'cloudflare'

export interface ModelsRequest {
    url: string
    method: 'GET' | 'POST'
    headers: Record<string, string>
    body?: string
    parser: ModelsParser
    /** a cheap authenticated request, for providers whose model list is public */
    keyCheck?: {
        url: string
        headers: Record<string, string>
        method?: 'GET' | 'POST'
        body?: string
    }
    /**
     * false when the list answers any key and there is no free check, so a 200 does not prove
     * the key works (nvidia, sambanova, sarvam, morph, inception, abacus, ai21)
     */
    verifiesKey: boolean
}

/** why a model list could not be read */
export type ModelsFailureReason = 'bad_key' | 'forbidden' | 'no_endpoint' | 'network'

const stripSlash = (url: string) => url.replace(/\/+$/, '')

const bearer = (key: string) => (key.startsWith('Bearer ') ? key : `Bearer ${key}`)

/** no key: ask without auth, for providers whose model list is public */
const bearerAuth = (key: string): Record<string, string> =>
    key ? { Authorization: bearer(key) } : {}

/** providers that have no model list endpoint, so the catalog stays the model list */
const NO_MODELS_ENDPOINT = new Set(['amazon-q', 'amazonq', 'aws', 'codewhisperer'])

/** model lists that answer any key (no free authenticated GET) */
const LIST_IGNORES_KEY = new Set(
    PROVIDER_REGISTRY.flatMap((entry) =>
        entry.listIgnoresKey ? [entry.id, ...(entry.aliases ?? [])] : []
    )
)

const COPILOT_HEADERS = COPILOT_CLIENT_HEADERS

function isGoogleOAuthToken(key: string): boolean {
    return key.startsWith('ya29.') || key.startsWith('Bearer ')
}

/**
 * Builds the request for a provider's model list, or `null` when the provider has none.
 * `baseUrl` is a user override (custom byok base url or subscription endpoint).
 */
export function resolveModelsRequest(
    provider: string,
    apiKey: string,
    baseUrl?: string
): ModelsRequest | null {
    const request = buildModelsRequest(provider, apiKey, baseUrl)
    if (!request) return null
    const normalized = (provider || '').toLowerCase().trim()
    const canonical = MODEL_CATALOG.aliases[normalized] || normalized
    const ignoresKey =
        normalized === 'ollama' ||
        (!baseUrl && (LIST_IGNORES_KEY.has(normalized) || LIST_IGNORES_KEY.has(canonical)))
    return { ...request, verifiesKey: !ignoresKey }
}

function buildModelsRequest(
    provider: string,
    apiKey: string,
    baseUrl?: string
): Omit<ModelsRequest, 'verifiesKey'> | null {
    const normalized = (provider || '').toLowerCase().trim()
    const canonical = MODEL_CATALOG.aliases[normalized] || normalized
    const headers: Record<string, string> = { Accept: 'application/json' }

    if (NO_MODELS_ENDPOINT.has(normalized) || NO_MODELS_ENDPOINT.has(canonical)) return null

    // the gemini subscription is google antigravity: its oauth token cannot read the ai studio
    // model list (403 insufficient scopes), so it asks the antigravity backend instead
    if (normalized === 'antigravity' || (normalized === 'gemini' && isGoogleOAuthToken(apiKey))) {
        return {
            url: 'https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels',
            method: 'POST',
            headers: {
                ...headers,
                ...bearerAuth(apiKey),
                'Content-Type': 'application/json',
                'User-Agent': 'google-antigravity-cli/1.0',
            },
            body: JSON.stringify({ project: 'aicode-consumers' }),
            parser: 'antigravity',
        }
    }

    if (normalized === 'google' || normalized === 'gemini') {
        const url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000'
        // AI Studio keys come as `AIza...` and `AQ....`; only real OAuth tokens go in a bearer header
        if (isGoogleOAuthToken(apiKey)) {
            return {
                url,
                method: 'GET',
                headers: { ...headers, ...bearerAuth(apiKey) },
                parser: 'google',
            }
        }
        return {
            url,
            method: 'GET',
            headers: { ...headers, 'x-goog-api-key': apiKey },
            parser: 'google',
        }
    }

    if (normalized === 'anthropic' || normalized === 'claude') {
        const base = baseUrl ? stripSlash(baseUrl) : 'https://api.anthropic.com'
        const url = base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`
        return {
            url: `${url}?limit=1000`,
            method: 'GET',
            headers: { ...headers, 'anthropic-version': '2023-06-01', 'x-api-key': apiKey },
            parser: 'anthropic',
        }
    }

    if (normalized === 'kimi') {
        // kimi code plan: chat goes to https://api.kimi.com/coding (anthropic protocol)
        return {
            url: 'https://api.kimi.com/coding/v1/models',
            method: 'GET',
            headers: { ...headers, ...bearerAuth(apiKey) },
            parser: 'openai',
        }
    }

    if (normalized === 'openrouter') {
        const auth = { ...headers, ...bearerAuth(apiKey) }
        return {
            url: 'https://openrouter.ai/api/v1/models',
            method: 'GET',
            headers: auth,
            parser: 'openrouter',
            keyCheck: { url: 'https://openrouter.ai/api/v1/key', headers: auth },
        }
    }

    if (normalized === 'huggingface') {
        const auth = { ...headers, ...bearerAuth(apiKey) }
        return {
            url: 'https://router.huggingface.co/v1/models',
            method: 'GET',
            headers: auth,
            parser: 'openai',
            keyCheck: { url: 'https://huggingface.co/api/whoami-v2', headers: auth },
        }
    }

    if (normalized === 'copilot' || normalized === 'github_copilot' || normalized === 'github') {
        const base = baseUrl ? stripSlash(baseUrl) : 'https://api.individual.githubcopilot.com'
        return {
            url: `${base}/models`,
            method: 'GET',
            headers: { ...headers, ...bearerAuth(apiKey), ...COPILOT_HEADERS },
            parser: 'copilot',
        }
    }

    if (normalized === 'codex' || normalized === 'chatgpt') {
        // the chatgpt subscription backend has no model list unless a custom base url is set
        if (!baseUrl) return null
        return {
            url: `${stripSlash(baseUrl)}/models`,
            method: 'GET',
            headers: { ...headers, ...bearerAuth(apiKey) },
            parser: 'openai',
        }
    }

    if (canonical === 'watsonx') {
        // the chat model list is public; the iam token exchange is the (free) key check
        const host = (baseUrl || WATSONX_DEFAULT_BASE_URL).replace(/\/ml\/v1\/?$|\/+$/g, '')
        const { apiKey: ibmKey } = parseWatsonxCredential(apiKey)
        return {
            url: `${host}/ml/v1/foundation_model_specs?version=2024-05-01&filters=function_text_chat&limit=200`,
            method: 'GET',
            headers,
            parser: 'watsonx',
            keyCheck: ibmKey
                ? {
                      url: IBM_IAM_TOKEN_URL,
                      method: 'POST',
                      headers: {
                          Accept: 'application/json',
                          'Content-Type': 'application/x-www-form-urlencoded',
                      },
                      body: new URLSearchParams({
                          grant_type: 'urn:ibm:params:oauth:grant-type:apikey',
                          apikey: ibmKey,
                      }).toString(),
                  }
                : undefined,
        }
    }

    if (canonical === 'thinkingmachines') {
        // chat uses the anthropic path, which has no model list; the openai path has one
        return {
            url: 'https://tinker.thinkingmachines.dev/services/tinker-prod/oai/api/v1/models',
            method: 'GET',
            headers: { ...headers, ...bearerAuth(apiKey) },
            parser: 'openai',
        }
    }

    if (normalized === 'perplexity' && !baseUrl) {
        // chat base is https://api.perplexity.ai, the model list is under /v1
        return {
            url: 'https://api.perplexity.ai/v1/models',
            method: 'GET',
            headers: { ...headers, ...bearerAuth(apiKey) },
            parser: 'openai',
        }
    }

    if (normalized === 'novita-ai' && !baseUrl) {
        const auth = { ...headers, ...bearerAuth(apiKey) }
        return {
            url: 'https://api.novita.ai/openai/models',
            method: 'GET',
            headers: auth,
            parser: 'openai',
            keyCheck: {
                url: 'https://api.novita.ai/openapi/v1/billing/balance/detail',
                headers: auth,
            },
        }
    }

    if (normalized === 'cohere') {
        // chat uses the /v2 compatibility base, but the model list lives at /v1/models
        return {
            url: 'https://api.cohere.com/v1/models?endpoint=chat&page_size=1000',
            method: 'GET',
            headers: { ...headers, ...bearerAuth(apiKey) },
            parser: 'openai',
        }
    }

    if (normalized === 'bedrock' || normalized === 'amazon-bedrock') {
        try {
            const { apiKey: bedrockKey, region } = parseBedrockCredential(apiKey)
            return {
                url: bedrockModelsURL(region),
                method: 'GET',
                headers: { ...headers, ...bearerAuth(bedrockKey) },
                parser: 'bedrock',
            }
        } catch {
            // Intentionally swallowed: invalid region or key shape fails when validated
            return null
        }
    }

    if (normalized === 'azure') {
        try {
            const { resource, apiKey: azureKey } = parseAzureCredential(apiKey)
            return {
                url: `${azureBaseURL(resource)}/models`,
                method: 'GET',
                headers: { ...headers, 'api-key': azureKey },
                parser: 'openai',
            }
        } catch {
            // Intentionally swallowed: missing resource name
            return null
        }
    }

    if (
        normalized === 'cloudflare' ||
        normalized === 'cloudflare-workers-ai' ||
        normalized === 'cloudflare-ai-gateway'
    ) {
        try {
            const cred = parseCloudflareCredential(apiKey)
            if (cred.gatewayId) {
                return {
                    url: `${cloudflareBaseURL(cred)}/models`,
                    method: 'GET',
                    headers: { ...headers, ...bearerAuth(cred.apiToken) },
                    parser: 'openai',
                }
            }
            return {
                url: `https://api.cloudflare.com/client/v4/accounts/${cred.accountId}/ai/models/search?per_page=200`,
                method: 'GET',
                headers: { ...headers, ...bearerAuth(cred.apiToken) },
                parser: 'cloudflare',
            }
        } catch {
            // Intentionally swallowed: missing account id
            return null
        }
    }

    if (normalized === 'vertex' || normalized === 'google-vertex') {
        try {
            const cred = parseVertexCredential(apiKey)
            return {
                url: vertexModelsURL(cred.location),
                method: 'GET',
                headers,
                parser: 'vertex',
            }
        } catch {
            // Intentionally swallowed: invalid service account JSON
            return null
        }
    }

    if (normalized === 'minimax-coding-plan' || normalized === 'minimax-cn-coding-plan') {
        const host =
            normalized === 'minimax-cn-coding-plan'
                ? 'https://api.minimax.cn/anthropic'
                : 'https://api.minimax.io/anthropic'
        return {
            url: `${host}/v1/models`,
            method: 'GET',
            headers: {
                ...headers,
                'anthropic-version': '2023-06-01',
                'x-api-key': apiKey,
            },
            parser: 'anthropic',
        }
    }

    const authHeaders = { ...headers, ...bearerAuth(apiKey) }

    if (normalized === 'openai') {
        const base = baseUrl ? stripSlash(baseUrl) : 'https://api.openai.com/v1'
        return { url: `${base}/models`, method: 'GET', headers: authHeaders, parser: 'openai' }
    }

    if (normalized === 'ollama') {
        const base = normalizeOllamaBaseUrl(baseUrl)
        return {
            url: `${base}/models`,
            method: 'GET',
            headers: apiKey && apiKey !== 'ollama' ? authHeaders : headers,
            parser: 'openai',
        }
    }

    const dynamic = DYNAMIC_ENDPOINTS[normalized] || DYNAMIC_ENDPOINTS[canonical]
    if (baseUrl) {
        const clean = stripSlash(baseUrl)
        const url = dynamic || /\/v\d+(\/|$)/.test(clean) ? `${clean}/models` : `${clean}/v1/models`
        return {
            url,
            method: 'GET',
            headers: { ...authHeaders, ...dynamic?.defaultHeaders },
            parser: 'openai',
        }
    }
    if (dynamic) {
        return {
            url: `${stripSlash(dynamic.baseURL)}/models`,
            method: 'GET',
            headers: { ...authHeaders, ...dynamic.defaultHeaders },
            parser: 'openai',
        }
    }
    return null
}

/** pulls the human readable reason out of a provider's error body */
export function extractProviderMessage(body: string): string | undefined {
    const text = (body || '').trim()
    if (!text) return undefined
    try {
        const json = JSON.parse(text)
        const err = json?.error
        const candidates = [
            err?.message,
            typeof err === 'string' ? err : undefined,
            json?.message,
            json?.detail?.message,
            typeof json?.detail === 'string' ? json.detail : undefined,
            json?.msg,
            json?.error_msg,
        ]
        const found = candidates.find((c) => typeof c === 'string' && c.trim())
        return found ? found.trim() : undefined
    } catch {
        // Intentionally swallowed: body is not json, fall back to plain text below
    }
    if (text.startsWith('<')) return undefined
    return text.slice(0, 300)
}

/** error codes and phrases that mean "this key is not recognised", even with a 400 or 403 */
const BAD_KEY_PATTERN =
    /api_key_invalid|bxnim0415e|api key could not be found|wrong_api_key|invalid_key|invalid[_ -]?api[_ -]?key|incorrect api key|api key not valid|invalid x-api-key|invalid_authentication|authentication_error|unauthenticated|invalid[_ -]?token|token (is )?(invalid|expired)|key (is )?(invalid|expired|revoked)/i

/**
 * Maps a failed model list response to the D4 outcome.
 * 401 (or a bad key code on 400/403): the provider does not know this key.
 * 402/403: the key is known but the account cannot use it (billing, region, restricted).
 * 404/405/501: no model list endpoint here.
 * anything else (429, 5xx): could not verify.
 */
export function classifyModelsFailure(status: number, body: string): ModelsFailureReason {
    if (status === 401) return 'bad_key'
    if ((status === 400 || status === 403) && BAD_KEY_PATTERN.test(body || '')) return 'bad_key'
    if (status === 402 || status === 403) return 'forbidden'
    if (status === 404 || status === 405 || status === 501) return 'no_endpoint'
    return 'network'
}

const NON_CHAT_NAME =
    /embed|bge-|whisper|tts|transcri|speech|audio|-asr\b|orpheus|lyria|rerank|moderation|guard|safety|detector|gliner|nvclip|translate|calibration|robotics|search-api|starcoder|flux|sdxl|stable-diffusion|dall-e|imagen|veo-|image-gen|gpt-image|compaction|-ocr|ocr-|^copilot-search|^exec-agent/i

const NON_CHAT_TYPE =
    /embed|image|video|audio|tts|speech|transcri|asr|rerank|moderation|classif|ocr|3d|music/

/** best effort chat model filter for providers that list every model type */
export function isChatModel(id: string, meta?: any): boolean {
    if (!id || typeof id !== 'string') return false
    if (meta && typeof meta === 'object') {
        // types are free text (stepfun answers in chinese), so reject only clear non-chat types
        const type = [meta.type, meta.model_type].find((t) => typeof t === 'string')?.toLowerCase()
        if (type && NON_CHAT_TYPE.test(type)) return false
        // stepfun
        const protocols = meta.supported_protocols
        if (Array.isArray(protocols) && protocols.length > 0 && !protocols.includes('chat')) {
            return false
        }
        // mistral
        if (meta.capabilities && typeof meta.capabilities.completion_chat === 'boolean') {
            return meta.capabilities.completion_chat
        }
        // cohere (`chat`), novita (`chat/completions`)
        const endpoints = meta.endpoints
        if (
            Array.isArray(endpoints) &&
            endpoints.length > 0 &&
            !endpoints.some((e: unknown) => typeof e === 'string' && e.includes('chat'))
        ) {
            return false
        }
        const output = meta.output_modalities ?? meta.modalities?.output
        if (Array.isArray(output) && output.length > 0 && !output.includes('text')) return false
        // nvidia (`/v1/decisions`), inception (`decisions`): the paths the model answers on
        const paths = meta.supported_endpoints
        if (
            Array.isArray(paths) &&
            paths.length > 0 &&
            !paths.some((e: unknown) => typeof e === 'string' && CHAT_PATH.test(e))
        ) {
            return false
        }
        // deepinfra: metadata.tags holds chat / image-gen / embed / tts
        const tags = meta.metadata?.tags
        if (Array.isArray(tags) && tags.length > 0 && !tags.includes('chat')) return false
    }
    return !NON_CHAT_NAME.test(id)
}

/** an api path a chat model answers on: chat completions, responses or messages */
const CHAT_PATH = /chat|responses|messages/i

/** the context window a provider states in its model list, under any of the names they use */
export function readContextWindow(m: any): number | undefined {
    if (!m || typeof m !== 'object') return undefined
    const candidates = [
        m.context_length,
        m.context_window,
        m.context_size,
        m.max_input_tokens,
        m.max_context_length,
        m.inputTokenLimit,
        m.top_provider?.context_length,
        m.metadata?.context_length,
        m.limit?.context,
        m.model_limits?.max_sequence_length,
        m.limits?.max_context_window_tokens,
        m.capabilities?.limits?.max_context_window_tokens,
        m.wafer?.context_length,
    ]
    for (const c of candidates) {
        const n = typeof c === 'string' ? Number(c) : c
        if (typeof n === 'number' && Number.isFinite(n) && n >= 1024) return Math.floor(n)
    }
    return undefined
}

export function formatModelLabel(id: string): string {
    if (!id) return ''
    const last = id.split(/[/:]/).pop() || id
    return last
        .split(/[-_]/)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ')
}

/**
 * The fields a list row states about its model, under the names the providers use. Every
 * reader below fills a record with them, so a field one provider adds is read in one place.
 */

/** true, false, or undefined when the row does not say if the model can call tools */
export function readModelTools(m: any): boolean | undefined {
    if (!m || typeof m !== 'object') return undefined
    const flags = [
        m.supports_tools, // nvidia
        m.tools, // abacus
        m.capabilities?.tools?.supported, // opencode
        m.capabilities?.supports?.tool_calls, // copilot
        m.capabilities?.function_calling, // mistral
        m.wafer?.capabilities?.tools, // wafer
    ]
    for (const flag of flags) {
        if (typeof flag === 'boolean') return flag
    }
    const lists: Array<[unknown, RegExp]> = [
        [m.supported_features, /^tools$/], // groq, inception
        [m.features, /^(tools|function-calling)$/], // cohere, novita
        [m.supported_parameters, /^tools$/], // openrouter, arcee
    ]
    for (const [list, word] of lists) {
        if (Array.isArray(list)) return list.some((v) => typeof v === 'string' && word.test(v))
    }
    return undefined
}

/** the reasoning levels a row states, and the level the provider runs when none is sent */
export function readModelLevels(m: any): {
    levels?: PickableReasoningLevel[]
    defaultLevel?: PickableReasoningLevel
} {
    if (!m || typeof m !== 'object') return {}
    let levels = readReasoningLevels(
        m.reasoning?.supported_efforts ?? // openrouter, huggingface
            m.reasoning_efforts?.valid_efforts ?? // moonshot
            m.reasoning_effort_support_list ?? // stepfun
            m.capabilities?.supports?.reasoning_effort // copilot
    )
    // anthropic: capabilities.effort.<level>.supported
    const effort = m.capabilities?.effort
    if (!levels && effort && typeof effort === 'object') {
        const named = Object.entries(effort)
            .filter(([, v]) => (v as { supported?: unknown } | null)?.supported === true)
            .map(([level]) => level)
        if (named.length > 0 || effort.supported === false) levels = readReasoningLevels(named)
    }
    // openrouter, arcee: a parameter list with no reasoning parameter states "no levels"
    const params = m.supported_parameters
    if (
        !levels &&
        Array.isArray(params) &&
        params.length > 0 &&
        !params.some((p: unknown) => typeof p === 'string' && p.includes('reasoning'))
    ) {
        levels = []
    }
    // google, antigravity, nvidia: a plain "no thinking" flag
    if (
        !levels &&
        (m.thinking === false || m.supportsThinking === false || m.supports_thinking === false)
    ) {
        levels = []
    }
    const stated = readReasoningLevels([
        m.reasoning?.default_effort ?? m.reasoning_efforts?.default_effort,
    ])?.[0]
    return {
        levels,
        defaultLevel: stated && levels?.includes(stated) ? stated : undefined,
    }
}

/** a day a list states (retirement), as yyyy-mm-dd. It may be in the future */
function readDay(value: unknown): string | undefined {
    const ms =
        typeof value === 'number'
            ? value > 1e12
                ? value
                : value * 1000
            : typeof value === 'string' && value.trim()
              ? Date.parse(value)
              : NaN
    return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString().slice(0, 10) : undefined
}

/** the record of one list row: what the row says, and nothing guessed from the id */
function toRecord(id: string, label: string, m: any, now: number): ModelOption {
    const record: ModelOption = { label, value: id }
    if (!m || typeof m !== 'object') return record
    const contextWindow = readContextWindow(m)
    if (contextWindow) record.contextWindow = contextWindow
    const tools = readModelTools(m)
    if (tools !== undefined) record.tools = tools
    const { levels, defaultLevel } = readModelLevels(m)
    if (levels) record.levels = levels
    if (defaultLevel) record.defaultLevel = defaultLevel
    const added = readModelDate(m.created ?? m.created_at ?? m.createdAt ?? m.release_date, now)
    if (added) record.added = added
    if (m.is_deprecated === true || m.deprecated === true) record.deprecated = true
    // openrouter: the day the provider stops serving the model
    const retires = readDay(m.expiration_date ?? m.deprecation_date)
    if (retires) {
        record.retires = retires
        if (Date.parse(retires) <= now) record.state = 'retired'
    }
    // groq: the model is listed but switched off
    if (m.active === false) record.state = 'retired'
    return record
}

/**
 * Removes what a whole list cannot be trusted on:
 * - one release day on every row is the day of the request (moonshot, wafer) or a constant
 *   (nvidia), not a release day
 * - "no tools" counts only when the same list says "tools" for another model. A list that
 *   never says yes does not use that field for tools
 */
function withoutListNoise(items: ModelOption[]): ModelOption[] {
    const days = new Set(items.map((i) => i.added).filter(Boolean))
    const dated = items.filter((i) => i.added).length
    const sameDay = dated >= 2 && days.size === 1
    const saysTools = items.some((i) => i.tools === true)
    if (!sameDay && saysTools) return items
    return items.map((item) => {
        const out = { ...item }
        if (sameDay) delete out.added
        if (!saysTools && out.tools === false) delete out.tools
        return out
    })
}

/** labels openrouter models: free ones say so in the label */
export function toOpenRouterModelItems(data: any[], now: number = Date.now()): ModelOption[] {
    return data
        .filter((m: any) => m && typeof m.id === 'string')
        .map((m: any) => {
            const isFree =
                (parseFloat(m.pricing?.prompt) === 0 && parseFloat(m.pricing?.completion) === 0) ||
                m.id.endsWith(':free') ||
                m.name?.toLowerCase().includes('(free)')
            const cleanName = String(m.name || m.id)
                .replace(/\(free\)/gi, '')
                .trim()
            return toRecord(m.id, isFree ? `(free) ${cleanName}` : cleanName, m, now)
        })
}

/** copilot: its list says which models the plan has switched on, and the api path of each */
function readCopilotModels(json: any, now: number): ModelOption[] {
    const items: ModelOption[] = []
    for (const m of Array.isArray(json?.data) ? json.data : []) {
        const id = m?.id
        if (typeof id !== 'string' || !id) continue
        const type = m.capabilities?.type
        if (typeof type === 'string' && type !== 'chat') continue
        if (!isChatModel(id, m)) continue
        const record = toRecord(id, m.name || formatModelLabel(id), m, now)
        if (m.policy?.state === 'disabled') record.state = 'off_plan'
        // a model with no chat completions path is called on the path its list names
        const paths: string[] = Array.isArray(m.supported_endpoints) ? m.supported_endpoints : []
        if (paths.length > 0 && !paths.includes('/chat/completions')) {
            if (paths.includes('/responses')) record.endpoint = 'responses'
            else if (paths.includes('/v1/messages')) record.endpoint = 'messages'
        }
        items.push(record)
    }
    return items
}

/** antigravity (the gemini plan): a map of id to model, with `disabled` for models off the plan */
function readAntigravityModels(json: any, now: number): ModelOption[] {
    const items: ModelOption[] = []
    const notChat = new Set<string>(
        [json?.imageGenerationModelIds, json?.audioTranscriptionModelIds]
            .flat()
            .filter((id): id is string => typeof id === 'string')
    )
    for (const [id, m] of Object.entries((json?.models || {}) as Record<string, any>)) {
        if (!id || id.startsWith('tab_') || id.startsWith('chat_2')) continue
        if (notChat.has(id) || /image|embedding|tts/.test(id)) continue
        // the plan lists some models under a longer id (gemini-3.8-flash-tiered). The long id
        // is the one the plan answers to, so it is the id of the record; the short id is the
        // name on the row and an id that older settings may still hold
        const plain = id.replace(/-(tiered|disabled)$/, '')
        const record = toRecord(id, m?.displayName || formatModelLabel(plain), m, now)
        if (plain !== id && id.endsWith('-tiered')) record.aliases = [plain]
        if (m?.disabled === true || id.endsWith('-disabled')) record.state = 'off_plan'
        items.push(record)
    }
    return items
}

/** watsonx: `lifecycle` holds the day a model came out, was deprecated and is withdrawn */
function readWatsonxModels(json: any, now: number): ModelOption[] {
    const items: ModelOption[] = []
    for (const m of json?.resources || []) {
        if (typeof m?.model_id !== 'string') continue
        const record = toRecord(m.model_id, m.label || formatModelLabel(m.model_id), m, now)
        const stage = (name: string): string | undefined => {
            const entry = Array.isArray(m.lifecycle)
                ? m.lifecycle.find((l: any) => l?.id === name)
                : undefined
            return readDay(entry?.start_date)
        }
        const added = readModelDate(stage('available'), now)
        if (added) record.added = added
        const deprecated = stage('deprecated')
        if (deprecated && Date.parse(deprecated) <= now) record.deprecated = true
        const withdrawn = stage('withdrawn')
        if (withdrawn) {
            record.retires = withdrawn
            if (Date.parse(withdrawn) <= now) record.state = 'retired'
        }
        items.push(record)
    }
    return items
}

function readGoogleModels(json: any, now: number): ModelOption[] {
    const items: ModelOption[] = []
    for (const m of json?.models || json?.publisherModels || []) {
        const id = String(m?.name || '')
            .replace(/^publishers\/google\/models\//, '')
            .replace(/^models\//, '')
        if (!id) continue
        const methods = m?.supportedGenerationMethods
        if (Array.isArray(methods) && !methods.includes('generateContent')) continue
        if (!(id.includes('gemini') || id.includes('gemma'))) continue
        if (!isChatModel(id)) continue
        if (/image|banana|deep-research|embedding|aqa|tts|live|native-audio/.test(id)) continue
        items.push(toRecord(id, m.displayName || formatModelLabel(id), m, now))
    }
    return items
}

function readBedrockModels(json: any, now: number): ModelOption[] {
    const items: ModelOption[] = []
    for (const m of Array.isArray(json?.modelSummaries) ? json.modelSummaries : []) {
        const id = m?.modelId
        if (typeof id !== 'string' || !id) continue
        const out = m.outputModalities
        if (Array.isArray(out) && out.length > 0 && !out.includes('TEXT')) continue
        if (m.modelLifecycle?.status === 'LEGACY') continue
        if (!isChatModel(id, m)) continue
        items.push(toRecord(id, m.modelName || formatModelLabel(id), m, now))
    }
    return items
}

function readCloudflareModels(json: any, now: number): ModelOption[] {
    const items: ModelOption[] = []
    for (const m of Array.isArray(json?.result) ? json.result : []) {
        const id = m?.name || m?.id
        if (typeof id !== 'string' || !id) continue
        const task = String(m?.task?.name || '').toLowerCase()
        if (task && !task.includes('text generation')) continue
        if (!isChatModel(id, m)) continue
        items.push(toRecord(id, formatModelLabel(id), m, now))
    }
    return items
}

/** the list shape most providers use: `data` (or `models`) holds rows with an `id` */
function readOpenAIStyleModels(json: any, now: number): ModelOption[] {
    const items: ModelOption[] = []
    const list = Array.isArray(json.data)
        ? json.data
        : Array.isArray(json.models)
          ? json.models
          : Array.isArray(json)
            ? json
            : []
    for (const m of list) {
        const row = typeof m === 'object' && m ? m : undefined
        const id = typeof m === 'string' ? m : row?.id || row?.name
        if (!id || typeof id !== 'string') continue
        if (!isChatModel(id, row)) continue
        // `name` is the label only where the row has an `id` too (cohere uses `name` as the id)
        const named =
            row?.display_name ||
            row?.displayName ||
            row?.wafer?.display_name ||
            (row?.id && typeof row.name === 'string' && row.name !== row.id ? row.name : '')
        items.push(toRecord(id, named || formatModelLabel(id), row, now))
    }
    return items
}

/**
 * The Claude models of Vertex. The list of Vertex holds only Google's own models, and Vertex
 * has no list of the partner models that a project enabled. So these ids come from the model
 * details, after the Gemini rows.
 */
function readVertexClaudeModels(): ModelOption[] {
    const items: ModelOption[] = []
    for (const id of listModelDetailIds('vertex')) {
        if (!id.startsWith('claude-')) continue
        const details = getModelDetails('vertex', id)
        const record: ModelOption = { label: details?.name || formatModelLabel(id), value: id }
        if (details?.contextWindow) record.contextWindow = details.contextWindow
        items.push(record)
    }
    return items
}

/**
 * Turns a provider's model list json into model records: one reader for each list shape.
 * A record holds what the list says (name, release day, tools, reasoning levels, plan
 * state, api path). Rows that are not chat models are left out.
 */
export function parseModelsResponse(
    parser: ModelsParser,
    json: any,
    now: number = Date.now()
): ModelOption[] {
    if (!json || typeof json !== 'object') return []

    if (parser === 'openrouter') {
        const data = Array.isArray(json.data) ? json.data : []
        const textOnly = data.filter((m: any) => {
            const out = m?.architecture?.output_modalities
            return !Array.isArray(out) || out.includes('text')
        })
        return withoutListNoise(toOpenRouterModelItems(textOnly, now))
    }
    if (parser === 'watsonx') return readWatsonxModels(json, now)
    if (parser === 'bedrock') return readBedrockModels(json, now)
    if (parser === 'cloudflare') return readCloudflareModels(json, now)
    if (parser === 'antigravity') return readAntigravityModels(json, now)
    if (parser === 'copilot') return withoutListNoise(readCopilotModels(json, now))
    if (parser === 'google') return readGoogleModels(json, now)
    if (parser === 'vertex') {
        const google = readGoogleModels(json, now)
        // a list with no Google model stays empty, as before: it is not a list of this key
        return google.length > 0 ? [...google, ...readVertexClaudeModels()] : google
    }
    if (parser === 'anthropic') {
        const items: ModelOption[] = []
        for (const m of json.data || []) {
            if (m?.id) items.push(toRecord(m.id, m.display_name || formatModelLabel(m.id), m, now))
        }
        return items
    }
    return withoutListNoise(readOpenAIStyleModels(json, now))
}

/**
 * D5 as a pure function: the catalog default, then the catalog order, then the provider's order.
 * Only models in `available` qualify, and never one of `exclude` (the model that failed).
 */
export function pickPreferredModel(
    provider: string,
    available: string[],
    exclude: string[] = []
): string | undefined {
    const normalized = (provider || '').toLowerCase().trim()
    const canonical = MODEL_CATALOG.aliases[normalized] || normalized
    const entry = MODEL_CATALOG.providers[canonical]
    const excluded = new Set(exclude.map((m) => m.toLowerCase().trim()))
    const usable = available.filter((m) => m && !excluded.has(m.toLowerCase()))
    const byId = new Map(usable.map((m) => [m.toLowerCase(), m]))
    for (const id of [entry?.defaultModel, ...(entry?.models || []).map((m) => m.id)]) {
        const hit = id ? byId.get(id.toLowerCase()) : undefined
        if (hit) return hit
    }
    return usable[0]
}

/**
 * The headers of a model list request, ready to send. Vertex takes a Google token of the
 * service account in place of the key, so the token is asked for here. Every other provider
 * gets the headers of its request as they are.
 */
export async function modelsRequestHeaders(
    provider: string,
    apiKey: string,
    headers: Record<string, string>,
    fetchFn: typeof fetch = fetch
): Promise<Record<string, string>> {
    if ((provider !== 'vertex' && provider !== 'google-vertex') || headers.Authorization) {
        return headers
    }
    const token = await getVertexAccessToken(parseVertexCredential(apiKey), fetchFn)
    return { ...headers, Authorization: `Bearer ${token}` }
}

export type ModelIdsResult =
    | { ok: true; ids: string[]; verified: boolean }
    | { ok: false; reason: ModelsFailureReason; status?: number; message?: string }

/** one uncached read of a provider's chat models, for runs without the cli cache (github action) */
export async function fetchProviderModelIds(
    provider: string,
    apiKey: string,
    baseUrl?: string,
    fetchFn: typeof fetch = fetch
): Promise<ModelIdsResult> {
    const request = resolveModelsRequest(provider, apiKey, baseUrl)
    if (!request) return { ok: false, reason: 'no_endpoint' }
    try {
        // the key counts as checked only when the key check answered ok (or there is none)
        let keyChecked = !request.keyCheck
        if (request.keyCheck) {
            const check = await fetchFn(request.keyCheck.url, {
                method: request.keyCheck.method || 'GET',
                headers: request.keyCheck.headers,
                body: request.keyCheck.body,
                signal: AbortSignal.timeout(8000),
            }).catch(() => undefined)
            keyChecked = Boolean(check?.ok)
            if (check && !check.ok) {
                const body = await check.text().catch(() => '')
                const reason = classifyModelsFailure(check.status, body)
                if (reason === 'bad_key' || reason === 'forbidden') {
                    return {
                        ok: false,
                        reason,
                        status: check.status,
                        message: extractProviderMessage(body),
                    }
                }
            }
        }
        request.headers = await modelsRequestHeaders(provider, apiKey, request.headers, fetchFn)
        const res = await fetchFn(request.url, {
            method: request.method,
            headers: request.headers,
            body: request.body,
            signal: AbortSignal.timeout(8000),
        })
        if (!res.ok) {
            const body = await res.text().catch(() => '')
            return {
                ok: false,
                reason: classifyModelsFailure(res.status, body),
                status: res.status,
                message: extractProviderMessage(body),
            }
        }
        const ids = parseModelsResponse(request.parser, await res.json()).map((m) => m.value)
        if (ids.length === 0) return { ok: false, reason: 'no_endpoint', status: res.status }
        return { ok: true, ids, verified: request.verifiesKey && keyChecked }
    } catch (err: any) {
        return { ok: false, reason: 'network', message: err?.message }
    }
}
