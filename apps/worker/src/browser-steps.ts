import { randomUUID } from 'node:crypto'

/**
 * The step strip of the Computer tab (CV-B): the last browser steps of the agent, with a
 * short label each and the picture of each in its own key. The server reads them for
 * GET /session/:id/browser-steps.
 */

export const BROWSER_STEP_LIMIT = 10
const BROWSER_STEP_TTL_SECONDS = 60 * 60

export const browserStepsKey = (sessionId: string) => `session_browser_steps:${sessionId}`
export const browserStepShotKey = (sessionId: string, stepId: string) =>
    `session_browser_step_shot:${sessionId}:${stepId}`

type BrowserStep = {
    id: string
    action: string
    label: string
    url: string
    title: string
    at: number
}

const MAX_LABEL = 60

const clip = (text: string, max: number) =>
    text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

/** the part of a url a person reads: the path, or the host for the home page */
export const shortUrl = (url: string | undefined): string => {
    if (!url) return ''
    try {
        const parsed = new URL(url)
        if (parsed.protocol === 'data:' || parsed.protocol === 'about:')
            return parsed.protocol.slice(0, -1)
        const path = `${parsed.pathname}${parsed.search}`
        return path && path !== '/' ? path : parsed.host
    } catch {
        return url
    }
}

type BrowserStepLabelInput = {
    action: string
    url?: string
    selector?: string
    targetLabel?: string
}

/** "Opened /login", "Clicked Sign in", "Typed in Email", "Took a screenshot" */
export const browserStepLabel = (data: BrowserStepLabelInput): string => {
    const { action, url, selector, targetLabel } = data
    const target = (targetLabel || selector || '').trim()
    switch (action) {
        case 'navigate':
            return clip(`Opened ${shortUrl(url) || 'a page'}`, MAX_LABEL)
        case 'click':
            return clip(target ? `Clicked ${target}` : 'Clicked', MAX_LABEL)
        case 'type':
            return clip(target ? `Typed in ${target}` : 'Typed', MAX_LABEL)
        case 'screenshot':
            return 'Took a screenshot'
        case 'get_console_errors':
            return 'Checked for errors'
        default:
            return clip(action || 'Browser step', MAX_LABEL)
    }
}

/** the part of an ioredis client the steps need */
interface StepRedis {
    rpush?: (key: string, value: string) => Promise<number>
    lpop?: (key: string, count?: number) => Promise<string | string[] | null>
    llen?: (key: string) => Promise<number>
    expire?: (key: string, seconds: number) => Promise<unknown>
    set?: (...args: any[]) => Promise<unknown>
    del?: (...keys: string[]) => Promise<unknown>
}

type RecordBrowserStep = {
    redis: StepRedis
    sessionId: string
    step: Omit<BrowserStep, 'id'>
    screenshot?: string
}

/**
 * Saves a step and its picture; the oldest steps past ten go, with their pictures. Returns
 * the step with its id, or null when Redis cannot take it.
 */
export const recordBrowserStep = async (data: RecordBrowserStep): Promise<BrowserStep | null> => {
    const { redis, sessionId, step, screenshot } = data
    if (typeof redis.rpush !== 'function') return null
    const saved: BrowserStep = { id: randomUUID().slice(0, 12), ...step }
    const listKey = browserStepsKey(sessionId)
    try {
        if (screenshot && typeof redis.set === 'function') {
            await redis.set(
                browserStepShotKey(sessionId, saved.id),
                screenshot,
                'EX',
                BROWSER_STEP_TTL_SECONDS
            )
        }
        const length = await redis.rpush(listKey, JSON.stringify(saved))
        if (typeof redis.expire === 'function') {
            await redis.expire(listKey, BROWSER_STEP_TTL_SECONDS)
        }
        const extra = length - BROWSER_STEP_LIMIT
        if (extra > 0 && typeof redis.lpop === 'function') {
            const removed = await redis.lpop(listKey, extra)
            const rows = Array.isArray(removed) ? removed : removed ? [removed] : []
            const shotKeys = rows
                .map((row) => {
                    try {
                        return browserStepShotKey(sessionId, String(JSON.parse(row).id))
                    } catch {
                        // Intentionally swallowed: a broken row has no picture to remove
                        return null
                    }
                })
                .filter((key): key is string => Boolean(key))
            if (shotKeys.length > 0 && typeof redis.del === 'function') {
                await redis.del(...shotKeys)
            }
        }
        return saved
    } catch (error) {
        console.warn('[BrowserSteps] could not save a step:', (error as Error)?.message || error)
        return null
    }
}
