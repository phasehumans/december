/**
 * Sorts a provider error into one kind from its http status and the provider's error code,
 * not from loose text matching (issue #619). Each kind gets its own message in the agent.
 */

import { isRetryableFailure } from '@december/shared'

import type { FailureKind, FailureRecord, FailureSource } from '@december/shared'

export type ProviderErrorKind =
    | 'bad_key'
    | 'forbidden'
    | 'no_credits'
    | 'rate_limit'
    | 'model_unavailable'
    | 'endpoint_not_found'
    | 'bad_request'
    | 'overloaded'
    | 'timeout'
    | 'unknown'

export interface ProviderErrorInfo {
    kind: ProviderErrorKind
    status?: number
    /** the provider's own code or type, lowercased (e.g. `model_not_found`, `not_found`) */
    code?: string
    message: string
}

const MODEL_CODES = new Set([
    'model_not_found',
    'model_not_available',
    'model_not_supported',
    'unsupported_model',
    'invalid_model',
    'model_not_exist',
    'model_does_not_exist',
])
const BAD_KEY_CODES = new Set([
    'invalid_api_key',
    'api_key_invalid',
    'authentication_error',
    'invalid_authentication_error',
    'unauthenticated',
    'invalid_authentication',
    'incorrect_api_key',
    'wrong_api_key',
    'invalid_key',
    'invalid_api_key_error',
])
const FORBIDDEN_CODES = new Set([
    'permission_error',
    'permission_denied',
    'permission-denied',
    'unsupported_country_region_territory',
    'forbidden',
])
const NO_CREDIT_CODES = new Set([
    'insufficient_quota',
    'insufficient_balance',
    'insufficient_credits',
    'billing_hard_limit_reached',
    'billing_not_active',
    'payment_required',
    'credit_balance_too_low',
    'insufficient_balance_error',
    'usage_limit_reached',
    'exceeded_current_quota_error',
    'quota_exceeded',
])

/** some providers answer an empty balance with 429 (moonshot, sakana) */
const NO_CREDIT_TEXT =
    /insufficient (account )?(balance|credits?|funds|quota)|not enough (balance|credits?)|positive balance|credit balance|balance is exhausted|suspended due to insufficient|out of credits|add credits|top up|no resource package/i
const RATE_CODES = new Set(['rate_limit_exceeded', 'rate_limit_error', 'resource_exhausted'])
const OVERLOAD_CODES = new Set(['overloaded_error', 'unavailable', 'service_unavailable'])

/** gateways (one-api / new-api) say "no channel for this model" with these phrases */
const NO_CHANNEL = /无可用渠道|no available channel/i

function parseJson(text: unknown): any {
    if (typeof text !== 'string') return undefined
    const start = text.indexOf('{')
    if (start === -1) return undefined
    try {
        return JSON.parse(text.slice(start))
    } catch {
        // Intentionally swallowed: message is not json
        return undefined
    }
}

function unwrap(error: any): any {
    let current = error
    for (let i = 0; i < 5 && current; i++) {
        if (current.originalError) current = current.originalError
        else break
    }
    return current
}

function firstString(...values: unknown[]): string | undefined {
    for (const v of values) {
        if (typeof v === 'string' && v.trim()) return v.trim()
    }
    return undefined
}

/**
 * OpenRouter answers "Provider returned error" and puts the real reason in the details:
 * `metadata.raw` (the upstream provider's body) and `metadata.provider_name`.
 */
function upstreamMessage(inner: any): string | undefined {
    const raw = inner?.metadata?.raw
    if (!raw) return undefined
    const parsed = typeof raw === 'string' ? parseJson(raw) : raw
    const text = firstString(
        parsed?.error?.message,
        parsed?.message,
        typeof parsed?.error === 'string' ? parsed.error : undefined,
        typeof raw === 'string' ? raw : undefined
    )
    if (!text) return undefined
    const from = firstString(inner?.metadata?.provider_name)
    return from ? `${from}: ${text}` : text
}

function firstNumber(...values: unknown[]): number | undefined {
    for (const v of values) {
        const n = typeof v === 'string' && /^\d{3}$/.test(v) ? Number(v) : v
        if (typeof n === 'number' && n >= 100 && n < 600) return n
    }
    return undefined
}

/**
 * Reads status, code and message from openai / anthropic / google sdk errors,
 * fetch style errors, and plain errors whose message holds the provider's json body.
 */
export function readProviderError(error: any): { status?: number; code?: string; message: string } {
    const e = unwrap(error)
    if (!e) return { message: 'Unknown error' }
    if (typeof e === 'string') {
        const body = parseJson(e)
        const leading = e.match(/^(\d{3})\b/)
        return {
            status: firstNumber(body?.error?.code, leading?.[1]),
            code: firstString(body?.error?.status, body?.error?.type)?.toLowerCase(),
            message: e,
        }
    }

    const body = e.error ?? e.response?.data ?? parseJson(e.message) ?? parseJson(e.cause?.message)
    const inner = body?.error ?? body
    const message =
        firstString(
            upstreamMessage(inner),
            inner?.message,
            body?.message,
            e.message,
            inner?.detail
        ) || String(e)
    const leading =
        typeof e.message === 'string'
            ? e.message.match(/^(\d{3})\b/) || e.message.match(/\berror \((\d{3})\)/i)
            : null

    const status = firstNumber(
        e.status,
        e.statusCode,
        e.response?.status,
        e.cause?.status,
        typeof inner?.code === 'number' ? inner.code : undefined,
        leading?.[1]
    )

    const code = firstString(
        typeof e.code === 'string' && !/^E[A-Z]+$/.test(e.code) ? e.code : undefined,
        typeof inner?.code === 'string' ? inner.code : undefined,
        inner?.status,
        inner?.type !== 'error' ? inner?.type : undefined,
        body?.type !== 'error' ? body?.type : undefined,
        e.type
    )?.toLowerCase()

    return { status, code, message }
}

/** a 404 that names a model (or the current model id) is about the model, not the url */
function mentionsModel(message: string, model?: string): boolean {
    const lower = message.toLowerCase()
    if (model && lower.includes(model.toLowerCase())) return true
    return /\bmodels?\b/.test(lower)
}

/** a 400 is about the model only when it says so: "model x does not exist", "invalid model" */
const MODEL_400 =
    /\bmodels?\b[^.\n]{0,60}\b(not exist|does not exist|not found|not supported|no longer supported|unsupported|not available|unavailable|no access|not have access|is invalid)\b|\b(invalid|unknown|unsupported) model\b|not a valid model/i

function isModelBadRequest(message: string, model?: string): boolean {
    if (MODEL_400.test(message)) return true
    // a 400 that names the requested model and says it is missing (sarvam: "should be one of").
    // naming the model alone is not enough: "max_tokens > 64000 for claude-sonnet-5" is a bad request
    if (!model || !message.toLowerCase().includes(model.toLowerCase())) return false
    return /not exist|not found|not supported|unsupported|not available|unavailable|should be one of|unknown|no access|not have access/i.test(
        message
    )
}

const FAILURE_TO_PROVIDER_ERROR: Record<FailureKind, ProviderErrorKind> = {
    off_plan: 'model_unavailable',
    no_tools: 'model_unavailable',
    retired: 'model_unavailable',
    model_not_found: 'model_unavailable',
    not_chat: 'model_unavailable',
    no_balance: 'no_credits',
    wrong_address: 'endpoint_not_found',
    bad_key: 'bad_key',
    forbidden: 'forbidden',
    rate_limit: 'rate_limit',
    busy: 'overloaded',
    timeout: 'timeout',
    too_long: 'bad_request',
    bad_request: 'bad_request',
    network: 'unknown',
    unknown: 'unknown',
}

export function classifyProviderError(error: any, model?: string): ProviderErrorInfo {
    const failure = readFailure(error, { provider: 'unknown', model, customBaseUrl: true })
    return {
        kind: FAILURE_TO_PROVIDER_ERROR[failure.kind],
        ...(failure.status !== undefined ? { status: failure.status } : {}),
        ...(failure.code ? { code: failure.code } : {}),
        message: failure.said,
    }
}

/** what the caller knows about the call that failed */
export interface FailureContext {
    /** the provider's id, as the run used it */
    provider: string
    providerName?: string
    model?: string
    modelName?: string
    source?: FailureSource
    /** the user set the base URL: a 404 that names no model is then a wrong address */
    customBaseUrl?: boolean
    /** the model is in the list the provider gave for this key or plan */
    listed?: boolean
    fallback?: { model: string; name: string }
}

const NO_TOOLS_TEXT =
    /tool (use|calling|calls?|choice)\W{0,3}\s*(is|are)? ?not supported|does(n't| not) support (tools?|tool use|tool calling|function calling)|tools? (is|are) not supported|no endpoints found that support tool use|function calling is not (supported|enabled)/i
const RETIRED_TEXT =
    /no longer (available|supported|served)|has been (retired|deprecated|decommissioned|removed)|\b(is|was) (retired|deprecated|decommissioned)\b|end[- ]of[- ]life/i
const NOT_CHAT_TEXT =
    /not a chat model|not supported in the v1\/chat\/completions|only supported in (the )?v1\/responses|is not supported for this request|does not support chat|use the (responses|completions) (api|endpoint)/i
const NOT_FOR_ACCOUNT_TEXT =
    /not found for account|not enabled for (your|this) (account|organization)/i
const TOO_LONG_TEXT =
    /prompt is too long|context (length|window)|maximum context|too many tokens|input is too long/i
const NETWORK_TEXT =
    /^connection error\.?$|fetch failed|econnrefused|econnreset|enotfound|socket hang up|network error/i

/** the codes node and bun give a request that never reached the server, or lost it */
const NETWORK_CODES = new Set([
    'ECONNREFUSED',
    'ECONNRESET',
    'ECONNABORTED',
    'ENOTFOUND',
    'EAI_AGAIN',
    'ENETUNREACH',
    'ENETDOWN',
    'EHOSTUNREACH',
    'EPIPE',
    'UND_ERR_SOCKET',
    'UND_ERR_CONNECT_TIMEOUT',
    'ConnectionRefused',
    'ConnectionClosed',
    'FailedToOpenSocket',
])

/** bun's own sentences: a compiled December runs on bun */
const BUN_NETWORK_TEXT =
    /unable to connect\. is the computer able|socket connection was closed|^terminated$/i

/** the connection failed: no answer of the provider, so the same request can be sent again */
export const isNetworkFailure = (error: unknown): boolean => {
    if (readProviderError(error).status) return false
    // an sdk wraps the error of fetch, which wraps the error of the socket
    let current: any = error
    for (let depth = 0; current && depth < 5; depth++) {
        if (NETWORK_CODES.has(current.code)) return true
        const text = typeof current.message === 'string' ? current.message.trim() : ''
        if (NETWORK_TEXT.test(text) || BUN_NETWORK_TEXT.test(text)) return true
        current = current.cause ?? current.originalError ?? current.error
    }
    return false
}

/** the kind of a failure, from the status, the provider's code and its own sentence */
function failureKind(error: any, context: FailureContext): FailureKind {
    const { status, code, message } = readProviderError(error)
    const e = unwrap(error)
    const model = context.model
    const isPlan = context.source === 'plan'

    if (
        e?.name === 'TimeoutError' ||
        e?.code === 'ETIMEDOUT' ||
        e?.cause?.code === 'ETIMEDOUT' ||
        status === 408 ||
        status === 504
    ) {
        return 'timeout'
    }

    // the model itself, most exact reason first
    if (NO_TOOLS_TEXT.test(message)) return 'no_tools'
    if ((status === 400 || status === 404 || status === 410) && RETIRED_TEXT.test(message)) {
        return 'retired'
    }
    if (NOT_CHAT_TEXT.test(message)) return 'not_chat'

    // nothing left to pay with: before the model codes, as some providers say it with 403 or 429
    if (code && NO_CREDIT_CODES.has(code)) return 'no_balance'
    if (
        (status === 429 || status === 402 || status === 403 || status === 400) &&
        NO_CREDIT_TEXT.test(message)
    ) {
        return 'no_balance'
    }
    if (status === 402) return 'no_balance'

    // a plan that lists the model and still refuses it (copilot), an account without it (nvidia)
    if (code === 'model_not_supported' && isPlan) return 'off_plan'
    if (NOT_FOR_ACCOUNT_TEXT.test(message)) return 'off_plan'

    if (code && MODEL_CODES.has(code)) return 'model_not_found'
    if (code && BAD_KEY_CODES.has(code)) return 'bad_key'
    if (NO_CHANNEL.test(message)) return 'model_not_found'

    switch (status) {
        case 401:
            return 'bad_key'
        case 403:
            return code === 'api_key_invalid' ? 'bad_key' : 'forbidden'
        case 404:
            if (mentionsModel(message, model)) return 'model_not_found'
            // a 404 that names no model: a wrong address when the user set the address, a
            // model the plan or account does not have when the provider listed it
            if (context.customBaseUrl) return 'wrong_address'
            return context.listed || isPlan ? 'off_plan' : 'model_not_found'
        case 429:
            return 'rate_limit'
        case 500:
        case 502:
        case 503:
        case 529:
            return 'busy'
        case 400:
        case 413:
        case 422:
            if (code === 'api_key_invalid' || /api key not valid/i.test(message)) return 'bad_key'
            if (TOO_LONG_TEXT.test(message)) return 'too_long'
            return isModelBadRequest(message, model) ? 'model_not_found' : 'bad_request'
        default:
            break
    }

    if (code && FORBIDDEN_CODES.has(code)) return 'forbidden'
    if (code && RATE_CODES.has(code)) return 'rate_limit'
    if (code && OVERLOAD_CODES.has(code)) return 'busy'

    // errors raised in the middle of a stream carry no status: the few plain words we trust
    const lower = message.toLowerCase()
    if (TOO_LONG_TEXT.test(message)) return 'too_long'
    if (lower.includes('insufficient credits') || /\b402\b/.test(lower)) return 'no_balance'
    if (/\b429\b|rate limit|quota/.test(lower)) return 'rate_limit'
    if (lower.includes('session expired')) return 'bad_key'
    if (lower.includes('timed out') || lower.includes('etimedout')) return 'timeout'
    if (isNetworkFailure(error)) return 'network'
    return 'unknown'
}

/**
 * Reads a failed model call into a failure record: the kind, and what the provider said in
 * its own words. describeFailure (in @december/shared) writes the text for the user.
 */
export function readFailure(error: unknown, context: FailureContext): FailureRecord {
    const { status, code, message } = readProviderError(error)
    const kind = failureKind(error, context)
    return {
        kind,
        provider: context.provider,
        providerName: context.providerName || context.provider,
        ...(context.model ? { model: context.model } : {}),
        ...(context.modelName ? { modelName: context.modelName } : {}),
        ...(status !== undefined ? { status } : {}),
        ...(code ? { code } : {}),
        said: message,
        retryable: isRetryableFailure(kind),
        ...(context.source ? { source: context.source } : {}),
        ...(context.fallback && (kind === 'retired' || kind === 'model_not_found')
            ? { fallback: context.fallback }
            : {}),
    }
}
