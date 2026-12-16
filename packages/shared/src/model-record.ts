import {
    DEFAULT_REASONING_LEVEL,
    WALLET_MODELS,
    fitReasoningLevel,
    reasoningLevelsFor,
} from './reasoning'

import type { PickableReasoningLevel } from './reasoning'

/**
 * One model of one provider, as every menu and every model client reads it. The provider's
 * own model list fills it first, then the model details December ships and updates, so no
 * part of December has to guess from the name of a model.
 *
 * `value` is the exact id the provider lists. December sends it unchanged.
 */

/** why a listed model cannot be picked. absent: the model can be used */
export type ModelState =
    /** the provider lists it, but this plan or key cannot run it */
    | 'off_plan'
    /** it cannot call tools, and the agent works only with tools */
    | 'no_tools'
    /** the provider has stopped serving it */
    | 'retired'
    /** the provider answered that it cannot run it (a listed id it does not know) */
    | 'unavailable'

export interface ModelRecord {
    label: string
    /** the exact id from the provider's list, sent unchanged */
    value: string
    contextWindow?: number
    /** false: the model cannot call tools. undefined: nothing says */
    tools?: boolean
    /** the provider still serves it, but has marked it as deprecated */
    deprecated?: boolean
    /** added in the last 30 days (see orderModelRecords) */
    isNew?: boolean
    /** the day the model came out (yyyy-mm-dd) */
    added?: string
    /** the reasoning levels the model takes. [] = none. undefined = nothing says */
    levels?: PickableReasoningLevel[]
    /** the level the provider runs when none is sent */
    defaultLevel?: PickableReasoningLevel
    state?: ModelState
    /** the provider's own words for `state`, when it gives any */
    note?: string
    /** the day the provider stops serving it (yyyy-mm-dd) */
    retires?: string
    /** the api path the provider lists for it, when it is not chat completions */
    endpoint?: 'responses' | 'messages'
    /** older ids of the same model that saved settings may hold */
    aliases?: string[]
    /** a dated copy of this id: menus show the plain id and hide the copy */
    copyOf?: string
}

/** a model is new for this many days after it came out */
export const NEW_MODEL_DAYS = 30

const DAY_MS = 24 * 60 * 60 * 1000

/** release dates before this are placeholders (0, or a constant some providers send) */
const EARLIEST_RELEASE_MS = Date.UTC(2020, 0, 1)

/**
 * The release day in a provider's model list, as yyyy-mm-dd. Lists state it as unix seconds,
 * milliseconds or a date text. undefined for a placeholder: zero, a date before 2020 or a
 * date in the future.
 */
export const readModelDate = (value: unknown, now: number = Date.now()): string | undefined => {
    let ms: number | undefined
    if (typeof value === 'number' && Number.isFinite(value)) {
        ms = value > 1e12 ? value : value * 1000
    } else if (typeof value === 'string' && value.trim()) {
        const text = value.trim()
        ms = /^\d{9,13}$/.test(text) ? readNumberDate(Number(text)) : Date.parse(text)
    }
    if (ms === undefined || !Number.isFinite(ms)) return undefined
    if (ms < EARLIEST_RELEASE_MS || ms > now + DAY_MS) return undefined
    return new Date(ms).toISOString().slice(0, 10)
}

const readNumberDate = (value: number): number => (value > 1e12 ? value : value * 1000)

export const isNewModel = (added: string | undefined, now: number = Date.now()): boolean => {
    if (!added) return false
    const ms = Date.parse(added)
    return Number.isFinite(ms) && now - ms >= -DAY_MS && now - ms <= NEW_MODEL_DAYS * DAY_MS
}

/** false for a model a menu shows in grey: it cannot be picked */
export const isPickableModel = (record: Pick<ModelRecord, 'state'>): boolean => !record.state

/** the short reason on a grey row */
export const modelStateNote = (record: Pick<ModelRecord, 'state'>): string | undefined => {
    if (record.state === 'off_plan') return 'not in your plan'
    if (record.state === 'no_tools') return 'no tools'
    if (record.state === 'retired') return 'retired'
    if (record.state === 'unavailable') return 'not available'
    return undefined
}

/**
 * The plain id of a dated or pinned copy: gpt-4.1-2025-04-14 is a copy of gpt-4.1, and
 * gemini-2.0-flash-001 of gemini-2.0-flash. undefined for an id with no date at its end.
 */
export const datedCopyBase = (id: string): string | undefined => {
    const match = id.match(
        /^(.+?)[-@:](?:\d{4}-\d{2}-\d{2}|\d{2}-\d{4}|\d{2}-\d{2}|\d{8}|\d{6}|\d{4}|0\d{2})$/
    )
    return match?.[1] || undefined
}

/**
 * The order and tags of a model menu:
 * - models that can be picked come first, the newest first by release day. Models with no
 *   release day keep the order they came in, after the dated ones
 * - models that cannot be picked (not in the plan, no tools, retired) go to the bottom
 * - `isNew` is set from the release day, and a dated copy of a listed id gets `copyOf`
 */
export const orderModelRecords = <T extends ModelRecord>(
    records: readonly T[],
    now: number = Date.now()
): T[] => {
    const ids = new Set(records.map((r) => r.value.toLowerCase()))
    const tagged = records.map((record, index) => {
        const base = datedCopyBase(record.value)
        const out: T = { ...record }
        if (isNewModel(record.added, now)) out.isNew = true
        else delete out.isNew
        if (base && ids.has(base.toLowerCase())) out.copyOf = base
        else delete out.copyOf
        return { record: out, index }
    })
    const rank = (r: T) => (isPickableModel(r) ? 0 : 1)
    tagged.sort((a, b) => {
        const byState = rank(a.record) - rank(b.record)
        if (byState !== 0) return byState
        const aDate = a.record.added || ''
        const bDate = b.record.added || ''
        if (aDate !== bDate) {
            if (!aDate) return 1
            if (!bDate) return -1
            return aDate < bDate ? 1 : -1
        }
        return a.index - b.index
    })
    return tagged.map((t) => t.record)
}

/**
 * The rows a model menu shows. With no search text the dated copies are hidden (the plain id
 * is there), except the model in use. A search finds every model.
 */
export const visibleModelRecords = <T extends ModelRecord>(
    records: readonly T[],
    query: string = '',
    activeModel?: string
): T[] => {
    const q = query.toLowerCase().trim()
    if (q) {
        return records.filter(
            (m) => m.label.toLowerCase().includes(q) || m.value.toLowerCase().includes(q)
        )
    }
    return records.filter((m) => !m.copyOf || m.value === activeModel)
}

/** the record of an id, or of an older id of the same model */
export const findModelRecord = <T extends ModelRecord>(
    records: readonly T[] | undefined,
    id: string | undefined | null
): T | undefined => {
    const wanted = (id || '').toLowerCase().trim()
    if (!wanted || !records) return undefined
    return (
        records.find((r) => r.value.toLowerCase() === wanted) ||
        records.find((r) => r.aliases?.some((a) => a.toLowerCase() === wanted))
    )
}

/**
 * The newest model that can be picked and can call tools: the model a new key or plan
 * starts on. Never one of `exclude` (the model that just failed).
 */
export const pickDefaultModelRecord = <T extends ModelRecord>(
    records: readonly T[],
    exclude: readonly string[] = []
): T | undefined => {
    const excluded = new Set(exclude.map((m) => m.toLowerCase().trim()))
    const usable = orderModelRecords(records).filter(
        (r) => isPickableModel(r) && !r.copyOf && !excluded.has(r.value.toLowerCase())
    )
    return usable.find((r) => r.tools !== false && !r.deprecated) || usable[0]
}

/** the menu name of a December credits model: "Opus 5.5", without the maker's name */
export const shortModelName = (label: string): string => label.replace(/^Claude\s+/, '')

/** the models December credits pay for, as records: the default first */
export const creditModelRecords = (): ModelRecord[] =>
    WALLET_MODELS.map((m) => {
        const levels = reasoningLevelsFor({ provider: 'anthropic', model: m.id })
        return {
            label: shortModelName(m.label),
            value: m.id,
            tools: true,
            levels,
            defaultLevel: fitReasoningLevel(levels, DEFAULT_REASONING_LEVEL),
        }
    })
