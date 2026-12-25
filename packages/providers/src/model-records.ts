import {
    creditModelRecords,
    isPickableModel,
    orderModelRecords,
    pickDefaultModelRecord,
} from '@december/shared'

import {
    classifyModelsFailure,
    extractProviderMessage,
    formatModelLabel,
    modelsRequestHeaders,
    parseModelsResponse,
    resolveModelsRequest,
} from './model-endpoints.ts'
import { getModelDetails } from './model-metadata.ts'
import { MODEL_CATALOG } from './models.ts'

import type { ModelOption, ModelsFailureReason } from './model-endpoints.ts'
import type { ModelState } from '@december/shared'

/**
 * The model records of a provider, for the terminal, the server and the web menu.
 *
 * A record is filled in this order: what the provider's own model list says, then the model
 * details December ships and updates daily (name, release day, tools, levels), then what
 * the provider answered for this account (a model that is off for the plan, or retired).
 */

/** what a provider answered when December ran a model: kept for 7 days, or until a refresh */
export interface LearnedModelState {
    state: ModelState
    /** the provider's own words */
    note?: string
    /** when it was learned (ms) */
    at: number
}

export const LEARNED_STATE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** December credits: its models come from December, not from a provider's list */
export const isCreditsProvider = (provider?: string | null): boolean => {
    const normalized = (provider || '').toLowerCase().trim()
    return normalized === 'december' || normalized === 'december_proxy'
}

const isVertexProvider = (provider: string): boolean => {
    const normalized = (provider || '').toLowerCase().trim()
    return normalized === 'vertex' || normalized === 'google-vertex'
}

const canonicalProvider = (provider: string): string => {
    const normalized = (provider || '').toLowerCase().trim()
    return MODEL_CATALOG.aliases[normalized] || normalized
}

/**
 * Fills the records of a list with the details the list does not state, marks the models
 * that cannot be picked, and puts them in menu order (see orderModelRecords).
 */
export function buildModelRecords(
    provider: string,
    listed: readonly ModelOption[],
    options: { learned?: Record<string, LearnedModelState>; now?: number } = {}
): ModelOption[] {
    const now = options.now ?? Date.now()
    const filled = listed.map((m) => {
        const record: ModelOption = { ...m }
        const details = getModelDetails(provider, m.value)
        const generated = m.label === m.value || m.label === formatModelLabel(m.value)
        if (details?.name && generated) record.label = details.name
        if (record.tools === undefined && details?.tools !== undefined) record.tools = details.tools
        if (details?.deprecated) record.deprecated = true
        if (!record.added && details?.added) record.added = details.added
        if (record.levels === undefined && details?.levels) record.levels = details.levels
        // the agent works only with tools
        if (!record.state && record.tools === false) record.state = 'no_tools'
        const learned = options.learned?.[m.value.toLowerCase()]
        if (!record.state && learned && now - learned.at < LEARNED_STATE_TTL_MS) {
            record.state = learned.state
            if (learned.note) record.note = learned.note
        }
        return record
    })
    return orderModelRecords(filled, now)
}

/**
 * The models December ships for a provider, as records: the list for a run with no network
 * and for a provider with no model list. December credits list their own models.
 */
export function catalogModelRecords(
    provider: string,
    options: { learned?: Record<string, LearnedModelState>; now?: number } = {}
): ModelOption[] {
    if (isCreditsProvider(provider)) return creditModelRecords()
    const entry = MODEL_CATALOG.providers[canonicalProvider(provider)]
    const listed: ModelOption[] = (entry?.models || []).map((m) => ({
        label: m.label,
        value: m.id,
        ...(typeof m.contextWindow === 'number' ? { contextWindow: m.contextWindow } : {}),
        // the gemini plan's longer ids: the short id is one that older settings may hold
        ...(m.id.endsWith('-tiered') ? { aliases: [m.id.slice(0, -'-tiered'.length)] } : {}),
    }))
    return buildModelRecords(provider, listed, options)
}

/**
 * The model a key or plan starts on, from its records: the default December ships for the
 * provider when the list has it, then the other models December ships in their order, then
 * the newest model that can call tools. Never a model that cannot be picked, and never one
 * of `exclude` (the model that just failed).
 *
 * Vertex: never a Claude model when the list has another one. A project runs a Claude model
 * only after it is enabled in Model Garden, so a new key must not start on one, or be
 * checked with one.
 */
export function pickPreferredRecord(
    provider: string,
    records: readonly ModelOption[],
    exclude: readonly string[] = []
): ModelOption | undefined {
    const excluded = new Set(exclude.map((m) => m.toLowerCase().trim()))
    const pickable = records.filter(
        (r) => isPickableModel(r) && r.value !== 'default' && !excluded.has(r.value.toLowerCase())
    )
    const ownModels = isVertexProvider(provider)
        ? pickable.filter((r) => !r.value.toLowerCase().startsWith('claude-'))
        : pickable
    const usable = ownModels.length > 0 ? ownModels : pickable
    if (isCreditsProvider(provider)) return usable[0]
    const entry = MODEL_CATALOG.providers[canonicalProvider(provider)]
    const byId = new Map<string, ModelOption>()
    for (const record of usable) {
        byId.set(record.value.toLowerCase(), record)
        for (const alias of record.aliases || []) {
            if (!byId.has(alias.toLowerCase())) byId.set(alias.toLowerCase(), record)
        }
    }
    for (const id of [entry?.defaultModel, ...(entry?.models || []).map((m) => m.id)]) {
        const hit = id ? byId.get(id.toLowerCase()) : undefined
        if (hit) return hit
    }
    return pickDefaultModelRecord(usable)
}

export type ModelRecordsResult =
    /** verified: false when the list answers any key, so the key itself is still unchecked */
    | { ok: true; models: ModelOption[]; verified: boolean }
    | { ok: false; reason: ModelsFailureReason; status?: number; message?: string }

const MODELS_TIMEOUT_MS = 8000

/**
 * One read of a provider's model list, as records in list order (not yet filled or ordered:
 * see buildModelRecords). The failure says why: bad key, forbidden, no list, or network.
 */
export async function fetchProviderModelRecords(
    provider: string,
    apiKey: string,
    baseUrl?: string,
    fetchFn: typeof fetch = fetch
): Promise<ModelRecordsResult> {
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
                signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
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
            signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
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
        const models = parseModelsResponse(request.parser, await res.json())
        if (models.length === 0) return { ok: false, reason: 'no_endpoint', status: res.status }
        return { ok: true, models, verified: request.verifiesKey && keyChecked }
    } catch (err: any) {
        return { ok: false, reason: 'network', message: err?.message }
    }
}
