import { createHash } from 'node:crypto'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import {
    buildModelRecords,
    catalogModelRecords,
    classifyModelsFailure,
    confirmModelWithTool,
    extractProviderMessage,
    type KeyToolCheckFailure,
    DEFAULT_CONTEXT_WINDOW,
    isCreditsProvider,
    LEARNED_STATE_TTL_MS,
    MODEL_DETAILS_CHECK_MS,
    fetchModelDetails,
    takeModelDetails,
    loadLearnedContextWindows,
    onContextWindowLearned,
    resolveContextWindow,
    MODEL_CATALOG,
    modelDetailsDate,
    parseModelsResponse,
    pickPreferredRecord,
    resolveModelsRequest,
} from '@december/providers'
import {
    DEFAULT_WALLET_MODEL,
    failureModelState,
    findModelRecord,
    isModelFailure,
    isPickableModel,
    resolveWalletModel,
} from '@december/shared'

import { getDecemberServerUrl } from './december-credits'
import { fetchOllamaTags } from './ollama'

import type { LearnedModelState, ModelOption, ModelsFailureReason } from '@december/providers'
import type { FailureSource, ModelState } from '@december/shared'

/** a list read less than this ago is used as it is; an older one is read again */
export const MODEL_LIST_FRESH_MS = 60 * 60 * 1000 // 1 hour
/** a list is kept this long, for a run with no network */
export const LIVE_MODEL_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days
const MODELS_TIMEOUT_MS = 8000

export interface LiveModelCacheEntry {
    timestamp: number
    /** the provider's list as records, in the order of the list */
    models: ModelOption[]
    /** what the provider answered when a model of this account ran (see LearnedModelState) */
    learned?: Record<string, LearnedModelState>
    /** older caches: ids that failed. Read as models the provider cannot run */
    unavailable?: string[]
}

const liveModelCache = new Map<string, LiveModelCacheEntry>()
let diskCacheLoaded = false
/** goes up with every change to the cache, so built lists are made again (see providerRecords) */
let cacheVersion = 0

function getModelsCacheFile(): string {
    if (process.env.DECEMBER_CONFIG_DIR) {
        return path.join(process.env.DECEMBER_CONFIG_DIR, 'models-cache.json')
    }
    const home = process.env.HOME || process.env.USERPROFILE || os.homedir()
    const canonicalFile = path.join(home, '.december', 'models-cache.json')
    const legacyFile = path.join(home, '.config', 'december', 'models-cache.json')
    if (existsSync(canonicalFile) || !existsSync(legacyFile)) {
        return canonicalFile
    }
    return legacyFile
}

let learnedWindowsLoaded = false

/**
 * Loads the context windows providers stated in errors in earlier runs (context-windows.json,
 * next to the model cache), and saves each new one, so a model is too long at most once.
 */
export function initLearnedContextWindows(): void {
    if (learnedWindowsLoaded) return
    learnedWindowsLoaded = true
    const isTestEnv =
        process.env.NODE_ENV === 'test' || !!process.env.BUN_TEST || !!process.env.VITEST
    if (isTestEnv && !process.env.DECEMBER_TEST_LOAD_CACHE) return
    const file = path.join(path.dirname(getModelsCacheFile()), 'context-windows.json')
    try {
        if (existsSync(file)) loadLearnedContextWindows(JSON.parse(readFileSync(file, 'utf-8')))
    } catch {
        // Intentionally swallowed: a broken file only means the windows are learned again
    }
    onContextWindowLearned((learned) => {
        fs.mkdir(path.dirname(file), { recursive: true })
            .then(() => fs.writeFile(file, JSON.stringify(learned, null, 2) + '\n'))
            .catch(() => {
                // Intentionally swallowed: the window still holds for this run
            })
    })
}

/** `<provider>:<16 hex fingerprint | default>:<base url>`; anything else holds a raw key */
function isFingerprintCacheKey(key: string): boolean {
    const second = key.split(':')[1] || ''
    return second === 'default' || /^[0-9a-f]{16}$/.test(second)
}

export function initDiskCacheSync(): void {
    if (diskCacheLoaded) return
    diskCacheLoaded = true
    const isTestEnv =
        process.env.NODE_ENV === 'test' || !!process.env.BUN_TEST || !!process.env.VITEST
    if (isTestEnv && !process.env.DECEMBER_TEST_LOAD_CACHE) return
    try {
        const cacheFile = getModelsCacheFile()
        if (existsSync(cacheFile)) {
            const raw = readFileSync(cacheFile, 'utf-8')
            const parsed = JSON.parse(raw)
            const now = Date.now()
            let droppedRawKeys = false
            for (const [k, v] of Object.entries(parsed as Record<string, LiveModelCacheEntry>)) {
                // older versions keyed the cache by the raw api key: drop those entries
                if (!isFingerprintCacheKey(k)) {
                    droppedRawKeys = true
                    continue
                }
                if (
                    v &&
                    typeof v.timestamp === 'number' &&
                    Array.isArray(v.models) &&
                    now - v.timestamp < LIVE_MODEL_CACHE_TTL_MS
                ) {
                    liveModelCache.set(k, v)
                    cacheVersion++
                }
            }
            if (droppedRawKeys) {
                saveDiskCache().catch(() => {
                    // Intentionally swallowed: the next save rewrites the file anyway
                })
            }
        }
    } catch {
        // Intentionally swallowed: ignore cache read errors
    }
}

export async function saveDiskCache(): Promise<void> {
    try {
        const cacheFile = getModelsCacheFile()
        const dir = path.dirname(cacheFile)
        await fs.mkdir(dir, { recursive: true }).catch(() => {})
        const obj: Record<string, LiveModelCacheEntry> = {}
        const now = Date.now()
        for (const [k, v] of liveModelCache.entries()) {
            if (now - v.timestamp < LIVE_MODEL_CACHE_TTL_MS) {
                obj[k] = v
            }
        }
        await fs.writeFile(cacheFile, JSON.stringify(obj, null, 2), 'utf-8')
    } catch {
        // Intentionally swallowed: ignore cache write errors
    }
}

/**
 * The daily model details (names, release days, tools, reasoning levels). The copy saved on
 * disk is taken at once. When the last check is older than 6 hours the file is read again
 * in the background, so the start of the terminal never waits for the network.
 */
export function loadDailyModelDetails(fetchFn: typeof fetch = fetch): Promise<void> {
    const file = path.join(path.dirname(getModelsCacheFile()), 'model-details.json')
    let checkedAt = 0
    try {
        if (existsSync(file)) {
            const saved = JSON.parse(readFileSync(file, 'utf-8')) as {
                checkedAt?: number
                details?: unknown
            }
            checkedAt = typeof saved.checkedAt === 'number' ? saved.checkedAt : 0
            if (takeModelDetails(saved.details) === 'used') cacheVersion++
        }
    } catch {
        // Intentionally swallowed: a damaged copy is read again from the network
    }
    if (Date.now() - checkedAt < MODEL_DETAILS_CHECK_MS) return Promise.resolve()
    return fetchModelDetails({ fetchFn }).then(async ({ result, file: details }) => {
        if (result === 'off' || result === 'not_reachable') return
        if (result === 'used') cacheVersion++
        try {
            await fs.mkdir(path.dirname(file), { recursive: true })
            // a refused file is not saved: only the time of the check is
            const keep = result === 'used' || result === 'not_newer' ? details : undefined
            await fs.writeFile(
                file,
                JSON.stringify({ checkedAt: Date.now(), ...(keep ? { details: keep } : {}) })
            )
        } catch {
            // Intentionally swallowed: the details still hold for this run
        }
    })
}

export function clearProviderModelsCache(provider?: string): void {
    cacheVersion++
    if (provider) {
        const prefix = `${provider.toLowerCase().trim()}:`
        for (const key of liveModelCache.keys()) {
            if (key.startsWith(prefix)) {
                liveModelCache.delete(key)
            }
        }
        saveDiskCache().catch(() => {})
    } else {
        liveModelCache.clear()
        diskCacheLoaded = false
        try {
            const cacheFile = getModelsCacheFile()
            if (existsSync(cacheFile)) {
                unlinkSync(cacheFile)
            }
        } catch {
            // Intentionally swallowed: ignore cache deletion errors
        }
    }
}

/** December credits have two names (december, december_proxy) and one cache */
const cacheProvider = (provider: string): string => {
    const normalized = (provider || '').toLowerCase().trim()
    return isCreditsProvider(normalized) ? 'december' : normalized
}

/** `<provider>:default:default` holds what was learned about a provider's models, not a list */
const learnedKey = (provider: string): string => `${cacheProvider(provider)}:default:default`

/** what the provider answered for the models of this account, by lowercase id */
function learnedStates(provider: string): Record<string, LearnedModelState> {
    initDiskCacheSync()
    const now = Date.now()
    const out: Record<string, LearnedModelState> = {}
    const entry = liveModelCache.get(learnedKey(provider))
    for (const id of entry?.unavailable || []) {
        out[id.toLowerCase()] = { state: 'unavailable', at: entry?.timestamp || now }
    }
    for (const [id, learned] of Object.entries(entry?.learned || {})) {
        if (now - learned.at < LEARNED_STATE_TTL_MS) out[id.toLowerCase()] = learned
    }
    return out
}

/**
 * Keeps what a provider answered when a model ran: off for this plan, retired, no tools, or
 * not available. The model stays in the menu, in grey at the bottom, with the reason. It is
 * forgotten after 7 days, or when the list is read again with `r` in /model.
 */
export function learnModelState(
    provider: string,
    model: string,
    learned: { state: ModelState; note?: string }
): void {
    const normalized = (provider || '').toLowerCase().trim()
    const id = (model || '').toLowerCase().trim()
    if (!normalized || !id) return
    initDiskCacheSync()
    const key = learnedKey(normalized)
    const entry = liveModelCache.get(key) || { timestamp: Date.now(), models: [] }
    entry.timestamp = Date.now()
    entry.learned = {
        ...entry.learned,
        [id]: { state: learned.state, note: learned.note, at: Date.now() },
    }
    liveModelCache.set(key, entry)
    cacheVersion++
    saveDiskCache().catch(() => {
        // Intentionally swallowed: the state still holds for this run
    })
}

/** the provider answered that it cannot run this model (see learnModelState) */
export function markModelUnavailable(provider: string, model: string): void {
    learnModelState(provider, model, { state: 'unavailable' })
}

/** forgets what was learned about a provider's models: its list was read again on request */
function forgetLearnedStates(provider: string): void {
    if (liveModelCache.delete(learnedKey(provider))) cacheVersion++
}

/** the models December ships for a provider: the list for a run with no network */
export const getCuratedProviderModels = (provider: string): ModelOption[] => {
    const normalized = (provider || '').toLowerCase().trim()
    const records = catalogModelRecords(normalized)
    return records.length > 0 ? records : [{ label: 'Default', value: 'default' }]
}

/**
 * The newest list for a provider that is not too old to use. The newest one belongs to the
 * credential that was checked or refreshed last, which is the active one; an older list from
 * another key or base url must not decide which models are valid.
 */
function newestLiveEntry(provider: string): LiveModelCacheEntry | undefined {
    initDiskCacheSync()
    const now = Date.now()
    const prefix = `${cacheProvider(provider)}:`
    let newest: LiveModelCacheEntry | undefined
    for (const [key, entry] of liveModelCache.entries()) {
        if (!key.startsWith(prefix)) continue
        // `<provider>:default:default` holds what was learned, not a list
        if (key.split(':')[1] === 'default') continue
        if (now - entry.timestamp >= LIVE_MODEL_CACHE_TTL_MS) continue
        if (!newest || entry.timestamp > newest.timestamp) newest = entry
    }
    return newest
}

const builtRecords = new Map<string, { key: string; records: ModelOption[] }>()

/**
 * The model records of a provider, in menu order: the provider's own list when December has
 * read one, else the list December ships. Each record is filled with the model details and
 * with what the provider answered for this account. Built once for each change of the cache.
 */
function providerRecords(provider: string, source: 'any' | 'live' = 'any'): ModelOption[] {
    const live = newestLiveEntry(provider)
    if (!live && source === 'live') return []
    const day = Math.floor(Date.now() / (24 * 60 * 60 * 1000))
    const key = `${cacheVersion}|${live?.timestamp ?? 'catalog'}|${modelDetailsDate()}|${day}`
    const memoKey = `${provider}|${source}`
    const hit = builtRecords.get(memoKey)
    if (hit && hit.key === key) return hit.records
    const learned = learnedStates(provider)
    // credits: December's own list, in its own order (the default model first)
    const records = isCreditsProvider(provider)
        ? live
            ? live.models
            : catalogModelRecords(provider)
        : live
          ? buildModelRecords(provider, live.models, { learned })
          : catalogModelRecords(provider, { learned })
    builtRecords.set(memoKey, { key, records })
    return records
}

export const getProviderModels = (provider: string): ModelOption[] => {
    const normalized = (provider || '').toLowerCase().trim()
    const records = providerRecords(normalized)
    return records.length > 0 ? records : [{ label: 'Default', value: 'default' }]
}

/** the record of a model of a provider, also by an older id of the same model */
export const getModelRecord = (provider: string, model?: string | null): ModelOption | undefined =>
    findModelRecord(providerRecords((provider || '').toLowerCase().trim()), model)

/**
 * What the agent needs to know about a model to call it: the id, the reasoning levels the
 * provider lists for it, and the api path when it is not chat completions. The levels and
 * the path are left out when nothing states them, and the model clients then use their rules.
 */
export const modelOptionsFor = (
    provider: string,
    model: string,
    /** what pays for the call, and whether the user set the base URL */
    call: { source?: FailureSource; customBaseUrl?: boolean } = {}
): {
    model: string
    reasoningLevels?: string[]
    endpoint?: string
    modelFacts: {
        name?: string
        listed: boolean
        source?: FailureSource
        customBaseUrl?: boolean
    }
} => {
    const record = getModelRecord(provider, model)
    const live = getLiveProviderModels(provider)
    return {
        model: record?.value || model,
        reasoningLevels: record?.levels,
        endpoint: record?.endpoint,
        // what the agent needs to say the right thing when the provider refuses the call
        modelFacts: {
            name: record?.label,
            listed: Boolean(findModelRecord(live, model)),
            ...call,
        },
    }
}

export type LiveModelsFailureReason = ModelsFailureReason | 'no_key'

export type LiveModelsResult =
    /** verified: false when the list answers any key, so the key itself is still unchecked */
    | { ok: true; models: ModelOption[]; verified: boolean }
    | { ok: false; reason: LiveModelsFailureReason; status?: number; message?: string }

const keyFingerprint = (apiKey: string): string =>
    createHash('sha256').update(apiKey).digest('hex').slice(0, 16)

const liveCacheKey = (provider: string, apiKey: string, baseUrl?: string): string =>
    `${provider}:${keyFingerprint(apiKey)}:${baseUrl || 'default'}`

async function readModelsResponse(
    res: Response
): Promise<{ ok: true; json: any } | { ok: false; status: number; body: string }> {
    if (res.ok) {
        return { ok: true, json: await res.json() }
    }
    const body = await res.text().catch(() => '')
    return { ok: false, status: res.status, body }
}

/**
 * December credits: the server says which models credits run, so a new one shows without a
 * new release. With no network, or an older server, the list December ships is used.
 */
async function fetchCreditModels(
    token: string | undefined,
    fetchFn: typeof fetch,
    options: { force?: boolean }
): Promise<LiveModelsResult> {
    const shipped = (): LiveModelsResult => ({
        ok: true,
        models: catalogModelRecords('december'),
        verified: true,
    })
    if (!token) return shipped()
    const cacheKey = liveCacheKey('december', token)
    const cached = liveModelCache.get(cacheKey)
    if (!options.force && cached && Date.now() - cached.timestamp < MODEL_LIST_FRESH_MS) {
        return { ok: true, models: providerRecords('december'), verified: true }
    }
    try {
        const res = await fetchFn(`${getDecemberServerUrl()}/api/v1/cli/models`, {
            method: 'GET',
            headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
        })
        if (!res.ok) return shipped()
        const body = (await res.json()) as { data?: { models?: unknown } }
        const listed = Array.isArray(body?.data?.models) ? body.data.models : []
        const models = listed.filter(
            (m): m is ModelOption =>
                Boolean(m) &&
                typeof (m as ModelOption).value === 'string' &&
                typeof (m as ModelOption).label === 'string' &&
                // credits run Claude models only: nothing else is taken from the answer
                resolveWalletModel((m as ModelOption).value) === (m as ModelOption).value
        )
        if (models.length === 0) return shipped()
        liveModelCache.set(cacheKey, { timestamp: Date.now(), models })
        cacheVersion++
        saveDiskCache().catch(() => {
            // Intentionally swallowed: cache write failure only costs a refetch
        })
        return { ok: true, models: providerRecords('december'), verified: true }
    } catch {
        // Intentionally swallowed: no network, the list December ships is used
        return shipped()
    }
}

/**
 * Asks the provider which models this key can use.
 * Returns the failure type (bad key, forbidden, no endpoint, network) instead of a fallback list,
 * so callers can tell "bad key" from "this provider has no model list".
 */
export async function fetchLiveProviderModels(
    provider: string,
    apiKey?: string,
    baseUrl?: string,
    fetchFn: typeof fetch = fetch,
    /** force: read the provider's list now, even when the cached one is fresh (`r` in /model) */
    options: { force?: boolean } = {}
): Promise<LiveModelsResult> {
    const normalized = (provider || '').toLowerCase().trim()

    if (isCreditsProvider(normalized)) {
        return fetchCreditModels(apiKey, fetchFn, options)
    }

    const effectiveKey = apiKey || (normalized === 'ollama' ? 'ollama' : '')
    if (!effectiveKey) {
        return { ok: false, reason: 'no_key' }
    }

    const cacheKey = liveCacheKey(normalized, effectiveKey, baseUrl)
    const request = resolveModelsRequest(normalized, effectiveKey, baseUrl)
    const cached = liveModelCache.get(cacheKey)
    if (!options.force && cached && Date.now() - cached.timestamp < MODEL_LIST_FRESH_MS) {
        return {
            ok: true,
            models: buildModelRecords(normalized, cached.models, {
                learned: learnedStates(normalized),
            }),
            verified: request?.verifiesKey ?? true,
        }
    }

    if (!request) {
        return { ok: false, reason: 'no_endpoint' }
    }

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

        const res = await fetchFn(request.url, {
            method: request.method,
            headers: request.headers,
            body: request.body,
            signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
        })
        const read = await readModelsResponse(res)
        if (read.ok === false) {
            return {
                ok: false,
                reason: classifyModelsFailure(read.status, read.body),
                status: read.status,
                message: extractProviderMessage(read.body),
            }
        }

        const live = parseModelsResponse(request.parser, read.json)
        if (live.length === 0) {
            return { ok: false, reason: 'no_endpoint', status: res.status }
        }

        let listed = live
        if (normalized === 'ollama') {
            const tags = await fetchOllamaTags(baseUrl, fetchFn).catch(() => undefined)
            if (tags?.reachable && tags.models.length > 0) {
                const ctxMap = new Map<string, number | undefined>(
                    tags.models.map((m) => [m.value, m.contextWindow])
                )
                listed = live.map((m) => {
                    const ctx = ctxMap.get(m.value)
                    return ctx
                        ? { ...m, label: m.value, contextWindow: ctx }
                        : { ...m, label: m.value }
                })
            } else {
                listed = live.map((m) => ({ ...m, label: m.value }))
            }
        }

        // a list read on request is the newest word of the provider: what an earlier run
        // learned about its models is forgotten
        if (options.force) forgetLearnedStates(normalized)
        liveModelCache.set(cacheKey, { timestamp: Date.now(), models: listed })
        cacheVersion++
        saveDiskCache().catch(() => {
            // Intentionally swallowed: cache write failure only costs a refetch
        })
        const models = buildModelRecords(normalized, listed, {
            learned: learnedStates(normalized),
        })
        return { ok: true, models, verified: request.verifiesKey && keyChecked }
    } catch (err: any) {
        return { ok: false, reason: 'network', message: err?.message }
    }
}

export type KeyCheckResult =
    | { status: 'valid'; models: ModelOption[] }
    | { status: 'rejected' | 'forbidden'; message?: string; httpStatus?: number }
    | {
          status: 'unverified'
          /** not_verifiable: the list answers any key, so it came back but proves nothing */
          reason: LiveModelsFailureReason | 'not_verifiable'
          message?: string
          models?: ModelOption[]
      }

/**
 * D4: checks a key with the provider's model list before december saves it.
 * rejected: do not save. forbidden: save and show the provider's reason.
 * unverified: save, december checks again on the first message.
 */
export async function checkProviderKey(
    provider: string,
    apiKey: string,
    baseUrl?: string,
    fetchFn: typeof fetch = fetch
): Promise<KeyCheckResult> {
    const normalized = (provider || '').toLowerCase().trim()
    const keep = liveCacheKey(normalized, apiKey, baseUrl)
    // a fresh check: never answer from a cached list
    liveModelCache.delete(keep)
    cacheVersion++

    const result = await fetchLiveProviderModels(normalized, apiKey, baseUrl, fetchFn)
    if (result.ok === false && result.reason === 'bad_key') {
        return { status: 'rejected', message: result.message, httpStatus: result.status }
    }

    // the key will be saved: drop lists read with any older key for this provider, and what
    // was learned with them
    for (const key of [...liveModelCache.keys()]) {
        if (key.startsWith(`${normalized}:`) && key !== keep) liveModelCache.delete(key)
    }
    cacheVersion++
    saveDiskCache().catch(() => {
        // Intentionally swallowed: cache write failure only costs a refetch
    })

    if (result.ok === true) {
        const models = providerRecords(normalized, 'live')
        const listed = models.length > 0 ? models : result.models
        // K3: when running against a real network (not unit-test mock fetchFn), confirm the
        // default model answers a 1-token request with a tool
        if (fetchFn === fetch && listed.length > 0) {
            const { instantiateProvider } = await import('./provider-factory')
            const client = instantiateProvider(normalized, apiKey, {
                authMethod: 'byok',
                baseURL: baseUrl,
            })
            const tried: string[] = []
            let candidate = pickPreferredRecord(normalized, listed, tried)?.value
            for (let attempt = 0; attempt < 3 && candidate; attempt++) {
                const toolCheck = await confirmModelWithTool({
                    client,
                    provider: normalized,
                    model: candidate,
                })
                if (toolCheck.ok) {
                    const updated = providerRecords(normalized, 'live')
                    return { status: 'valid', models: updated.length > 0 ? updated : listed }
                }
                const toolFailure = toolCheck as KeyToolCheckFailure
                if (!isModelFailure(toolFailure.kind)) {
                    if (toolFailure.reason === 'bad_key') {
                        return { status: 'rejected', message: toolFailure.message }
                    }
                    if (toolFailure.reason === 'forbidden' || toolFailure.reason === 'no_credits') {
                        return { status: 'forbidden', message: toolFailure.message }
                    }
                    return {
                        status: 'unverified',
                        reason: 'network',
                        message: toolFailure.message,
                        models: listed,
                    }
                }
                const learnedState = failureModelState(toolFailure.kind)
                if (learnedState) {
                    learnModelState(normalized, candidate, {
                        state: learnedState,
                        note: toolFailure.message,
                    })
                }
                tried.push(candidate)
                candidate = pickPreferredRecord(normalized, listed, tried)?.value
            }
            const after = providerRecords(normalized, 'live')
            return { status: 'valid', models: after.length > 0 ? after : listed }
        }
        if (result.verified) return { status: 'valid', models: listed }
        return { status: 'unverified', reason: 'not_verifiable', models: listed }
    }
    if (result.reason === 'forbidden') {
        return { status: 'forbidden', message: result.message, httpStatus: result.status }
    }
    return { status: 'unverified', reason: result.reason, message: result.message }
}

/** Seeds the live model cache directly (used after local Ollama discovery) */
export function cacheLiveProviderModels(
    provider: string,
    apiKey: string,
    baseUrl: string | undefined,
    models: ModelOption[]
): void {
    const normalized = (provider || '').toLowerCase().trim()
    const key = liveCacheKey(normalized, apiKey || 'ollama', baseUrl)
    liveModelCache.set(key, { timestamp: Date.now(), models })
    cacheVersion++
    saveDiskCache().catch(() => {
        // Intentionally swallowed: cache write failure only costs a refetch
    })
}

/** the list December read from the provider, or undefined when it has not read one yet */
export const getLiveProviderModels = (provider: string): ModelOption[] | undefined => {
    const normalized = (provider || '').toLowerCase().trim()
    return newestLiveEntry(normalized) ? providerRecords(normalized, 'live') : undefined
}

/**
 * The name of a model id. With a provider, the name on that provider's own row wins (a
 * December credits model reads "Opus 5.5"); else the first provider that lists the id.
 */
export const getModelLabel = (value: string, provider?: string) => {
    if (provider) {
        const own = getModelRecord(provider, value)
        if (own) return own.label
    }
    const allProviders = [
        'anthropic',
        'google',
        'openai',
        'openrouter',
        'deepseek',
        'groq',
        'huggingface',
        'kimi',
        'moonshot',
        'mistral',
        'xai',
        'xiaomi',
        'zai',
        'nvidia',
        'sambanova',
        'cerebras',
        'siliconflow',
        'together',
        'hyperbolic',
        'fireworks',
        'perplexity',
        'cohere',
        'copilot',
        'claude',
        'codex',
        'minimax',
        'dashscope',
        'arcee',
        'meta',
        'sakana',
        'sarvam',
        'stepfun',
        'upstage',
        'thinkingmachines',
        'abacus',
        'ai21',
        'deepinfra',
        'inception',
        'morph',
        'nebius',
        'novita-ai',
        'tencent-tokenhub',
        'volcengine',
        'wafer.ai',
        'watsonx',
        'amazon-q',
        'december',
    ]
    for (const p of allProviders) {
        const models = getProviderModels(p)
        const found = models.find((m) => m.value === value)
        if (found) return found.label
    }
    return value
}

export const isValidModelForProvider = (provider: string, model?: string): boolean => {
    if (!model) return false
    const normalized = (provider || '').toLowerCase().trim()
    if (isCreditsProvider(normalized)) {
        // a credits model, or another Claude model with a price. `auto` is not a model to pick
        const id = model.toLowerCase().trim()
        if (!id || id === 'auto' || id === 'december-auto') return false
        return resolveWalletModel(model) !== null
    }

    const canonical = MODEL_CATALOG.aliases[normalized] || normalized

    // once the provider has told us its models, that list is the only truth. A model the
    // list marks as off for the plan, retired or without tools is not one to start on
    const live = getLiveProviderModels(normalized)
    if (live && live.length > 0) {
        const record = findModelRecord(live, model)
        return Boolean(record && isPickableModel(record))
    }

    if (normalized === 'openrouter' && (model.includes('/') || model.includes(':'))) return true
    if (
        (canonical === 'kimi' ||
            canonical === 'moonshot' ||
            normalized === 'kimi-code-plan' ||
            normalized === 'kimi-code' ||
            normalized === 'kimi-code-plan-cn' ||
            normalized === 'kimi-code-plan-global' ||
            normalized === 'moonshot-code-plan') &&
        (model.includes('/') ||
            model.startsWith('kimi') ||
            model.startsWith('k3') ||
            model.startsWith('moonshot') ||
            model === 'k3')
    )
        return true
    if (canonical === 'arcee' && (model.includes('/') || model.includes(':'))) return true
    if (
        canonical === 'meta' &&
        (model.includes('/') || model.includes(':') || model.startsWith('llama'))
    )
        return true
    if (
        (canonical === 'xiaomi' || normalized === 'mimo') &&
        (model.includes('/') || model.startsWith('mimo'))
    )
        return true
    if (
        (canonical === 'zai' || normalized === 'zhipu' || normalized === 'zhipuai') &&
        (model.includes('/') || model.startsWith('glm'))
    )
        return true
    if (
        canonical === 'sakana' &&
        (model.includes('/') || model.startsWith('fugu') || model.startsWith('sakana'))
    )
        return true
    if (
        (canonical === 'thinkingmachines' || normalized === 'tinker' || normalized === 'inkling') &&
        (model.includes('/') ||
            model.startsWith('inkling') ||
            model.startsWith('trinity') ||
            model.startsWith('thinkingmachines'))
    )
        return true
    if (
        canonical === 'anthropic' &&
        (model.startsWith('claude') ||
            model.includes('sonnet') ||
            model.includes('opus') ||
            model.includes('haiku'))
    )
        return true
    if (
        canonical === 'openai' &&
        (model.startsWith('gpt') ||
            model.startsWith('o1') ||
            model.startsWith('o3') ||
            model.startsWith('o4'))
    )
        return true
    if (
        (canonical === 'google' || canonical === 'antigravity') &&
        (model.startsWith('gemini') ||
            model.startsWith('gemma') ||
            model.startsWith('claude') ||
            model.startsWith('gpt-oss'))
    )
        return true
    if (canonical === 'deepseek' && model.startsWith('deepseek')) return true
    if (
        canonical === 'groq' &&
        (model.startsWith('llama') ||
            model.startsWith('qwen') ||
            model.startsWith('deepseek') ||
            model.startsWith('mixtral'))
    )
        return true
    if (
        canonical === 'mistral' &&
        (model.startsWith('mistral') ||
            model.startsWith('codestral') ||
            model.startsWith('pixtral') ||
            model.startsWith('ministral'))
    )
        return true
    if (canonical === 'xai' && model.startsWith('grok')) return true
    if (canonical === 'dashscope' && (model.startsWith('qwen') || model.includes('qwen')))
        return true
    if (canonical === 'minimax' && (model.startsWith('MiniMax') || model.startsWith('minimax')))
        return true
    if (canonical === 'cohere' && model.startsWith('command')) return true
    if (canonical === 'amazon-q') return true
    if (canonical === 'ollama') return Boolean(model.trim())

    const lower = model.toLowerCase().trim()
    const models = getProviderModels(provider)
    if (models.some((m) => m.value.toLowerCase() === lower)) return true

    const canonicalModels = getProviderModels(canonical)
    if (canonicalModels.some((m) => m.value.toLowerCase() === lower)) return true

    return false
}

/**
 * D5: the model a key or plan starts on. The default December ships for the provider when
 * the provider offers it, then the other shipped models in their order, then the newest
 * model that can call tools. Never a model in grey, and never one of `exclude` (the model
 * that failed).
 */
export const pickModelForProvider = (
    provider: string,
    exclude: string[] = []
): string | undefined => {
    const normalized = (provider || '').toLowerCase().trim()
    return pickPreferredRecord(normalized, providerRecords(normalized), exclude)?.value
}

/** the hint under a model-not-available error */
/** the key line under a failed model: keys only, the sentence comes from describeFailure */
export const modelFallbackHint = (fallback?: string): string | undefined =>
    fallback ? `[Enter] switch to ${fallback} and retry · [m] /model · [Esc] dismiss` : undefined

export const getDefaultModelForProvider = (provider: string): string => {
    const normalized = (provider || '').toLowerCase().trim()
    if (normalized === 'ollama') {
        return getLiveProviderModels('ollama')?.[0]?.value || 'qwen3:8b'
    }
    return pickModelForProvider(provider) || 'gemini-3.8-flash'
}

export const ensureValidModelForProvider = (provider: string, model?: string): string => {
    const normalizedProvider = (provider || '').toLowerCase().trim()
    if (isCreditsProvider(normalizedProvider)) {
        // a saved `december-auto` (the old single credits model) runs the default model
        const listed = getModelRecord(normalizedProvider, model)
        if (listed && isPickableModel(listed)) return listed.value
        return isValidModelForProvider(normalizedProvider, model)
            ? resolveWalletModel(model) || DEFAULT_WALLET_MODEL
            : pickModelForProvider(normalizedProvider) || DEFAULT_WALLET_MODEL
    }
    if (
        (normalizedProvider === 'thinkingmachines' ||
            normalizedProvider === 'tinker' ||
            normalizedProvider === 'inkling') &&
        model
    ) {
        const lowerModel = model.toLowerCase().trim()
        if (lowerModel === 'inkling') return 'thinkingmachines/Inkling'
        if (lowerModel === 'inkling:peft:262144') return 'thinkingmachines/Inkling:peft:262144'
    }
    if (model && isValidModelForProvider(provider, model)) {
        // an older id of the same model reads as the id the provider lists today
        return getModelRecord(normalizedProvider, model)?.value || model
    }
    return getDefaultModelForProvider(provider)
}

/**
 * The context window for a model: a window the provider stated in an error, what the provider's
 * own model list says when we have read it (G3), the catalog, then models.dev (see
 * resolveContextWindow), else 500k. The agent compacts against the same number.
 */
export const getModelContextWindow = (model: string, provider?: string): number => {
    initLearnedContextWindows()
    const wanted = (model || '').toLowerCase().trim()
    let live: number | undefined
    if (wanted && provider) {
        // the active provider's own list (another provider may serve the same id differently)
        const entry = newestLiveEntry(provider.toLowerCase().trim())
        live = findModelRecord(entry?.models, wanted)?.contextWindow
    }
    return resolveContextWindow({ model, provider, live }) ?? DEFAULT_CONTEXT_WINDOW
}
