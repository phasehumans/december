import { describe, expect, it } from 'bun:test'

import {
    BROWSER_STEP_LIMIT,
    COMPUTER_STEP_MAX_PER_SESSION,
    STEP_PICTURE_MAX_BYTES,
    browserStepLabel,
    browserStepShotKey,
    browserStepsKey,
    recordBrowserStep,
    shortUrl,
    stepPictureKey,
} from '../../src/browser-steps'
import { screenSleep } from '../../src/screen-sleep'

import type { ComputerStepStore, NewComputerStepRow } from '../../src/browser-steps'

/** a Redis list and keys in memory */
const memoryRedis = () => {
    const lists = new Map<string, string[]>()
    const keys = new Map<string, string>()
    return {
        lists,
        keys,
        rpush: async (key: string, value: string) => {
            const list = lists.get(key) ?? []
            list.push(value)
            lists.set(key, list)
            return list.length
        },
        lpop: async (key: string, count = 1) => {
            const list = lists.get(key) ?? []
            return list.splice(0, count)
        },
        expire: async () => 1,
        set: async (key: string, value: string) => {
            keys.set(key, value)
            return 'OK'
        },
        del: async (...names: string[]) => {
            for (const name of names) keys.delete(name)
            return names.length
        },
    }
}

describe('browser step labels (step strip of the Computer tab)', () => {
    it('says what the agent did, in a few words', () => {
        expect(browserStepLabel({ action: 'navigate', url: 'http://localhost:3000/login' })).toBe(
            'Opened /login'
        )
        expect(browserStepLabel({ action: 'navigate', url: 'http://localhost:3000/' })).toBe(
            'Opened localhost:3000'
        )
        expect(
            browserStepLabel({ action: 'click', selector: 'button#go', targetLabel: 'Sign in' })
        ).toBe('Clicked Sign in')
        expect(browserStepLabel({ action: 'click', selector: 'button#go' })).toBe(
            'Clicked button#go'
        )
        expect(browserStepLabel({ action: 'type', selector: '#email', targetLabel: 'Email' })).toBe(
            'Typed in Email'
        )
        expect(browserStepLabel({ action: 'screenshot' })).toBe('Took a screenshot')
        expect(browserStepLabel({ action: 'get_console_errors' })).toBe('Checked for errors')
    })

    it('keeps labels short', () => {
        const label = browserStepLabel({ action: 'click', targetLabel: 'x'.repeat(200) })
        expect(label.length).toBeLessThanOrEqual(60)
    })

    it('reads odd urls', () => {
        expect(shortUrl('data:text/html,<b>hi</b>')).toBe('data')
        expect(shortUrl('not a url')).toBe('not a url')
        expect(shortUrl('http://a.dev/x?y=1')).toBe('/x?y=1')
    })
})

describe('saved browser steps', () => {
    it('keeps the last ten steps and removes the pictures of older ones', async () => {
        const redis = memoryRedis()
        const ids: string[] = []
        for (let i = 0; i < BROWSER_STEP_LIMIT + 3; i++) {
            const saved = await recordBrowserStep({
                redis,
                sessionId: 's1',
                step: { action: 'click', label: `Clicked ${i}`, url: 'u', title: '', at: i },
                screenshot: `data:image/jpeg;base64,${i}`,
                store: null,
            })
            ids.push(saved!.id)
        }
        const list = redis.lists.get(browserStepsKey('s1'))!
        expect(list).toHaveLength(BROWSER_STEP_LIMIT)
        expect(JSON.parse(list[0]!).label).toBe('Clicked 3')
        expect(redis.keys.has(browserStepShotKey('s1', ids[0]!))).toBe(false)
        expect(redis.keys.get(browserStepShotKey('s1', ids[12]!))).toBe('data:image/jpeg;base64,12')
        expect(redis.keys.size).toBe(BROWSER_STEP_LIMIT)
    })

    it('does nothing with a Redis that cannot keep lists', async () => {
        expect(
            await recordBrowserStep({
                redis: {},
                sessionId: 's1',
                step: { action: 'click', label: 'x', url: '', title: '', at: 0 },
                store: null,
            })
        ).toBeNull()
    })
})

/** the database and the file store in memory, with the same trim the prisma store does */
const memoryStore = (options: { failPut?: boolean; failCreate?: boolean } = {}) => {
    const rows: NewComputerStepRow[] = []
    const objects = new Map<string, Uint8Array>()
    const store: ComputerStepStore = {
        createStep: async (row) => {
            if (options.failCreate) throw new Error('foreign key: the session is gone')
            rows.push({ ...row })
        },
        clearPicture: async ({ sessionId, stepId }) => {
            const row = rows.find((item) => item.id === stepId && item.sessionId === sessionId)
            if (row) row.imageKey = null
        },
        trimSteps: async ({ sessionId, keep }) => {
            const mine = rows.filter((row) => row.sessionId === sessionId)
            const extra = mine.length - keep
            if (extra <= 0) return []
            const removed = mine.slice(0, extra)
            for (const row of removed) rows.splice(rows.indexOf(row), 1)
            return removed.map((row) => row.imageKey).filter((key): key is string => Boolean(key))
        },
        putBytes: async ({ key, bytes }) => {
            if (options.failPut) throw new Error('the file store is down')
            objects.set(key, bytes)
        },
        deleteBytes: async (key) => {
            objects.delete(key)
        },
    }
    return { store, rows, objects }
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const jpegUrl = `data:image/jpeg;base64,${Buffer.from(JPEG).toString('base64')}`

describe('kept steps (DT14-A: the strip after the sandbox is gone)', () => {
    it('keeps the step row with its tool call and pointer, and the picture in the file store', async () => {
        const redis = memoryRedis()
        const { store, rows, objects } = memoryStore()
        const saved = await recordBrowserStep({
            redis,
            sessionId: 's1',
            step: {
                action: 'computer_left_click',
                label: 'Clicked at 4, 5',
                url: '',
                title: '',
                at: 1000,
                toolCallId: 'call-1',
                x: 4,
                y: 5,
            },
            screenshot: jpegUrl,
            screenshotBytes: JPEG,
            store,
        })
        expect(saved).toMatchObject({ toolCallId: 'call-1', x: 4, y: 5, hasPicture: true })
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
            id: saved!.id,
            sessionId: 's1',
            toolCallId: 'call-1',
            action: 'computer_left_click',
            url: null,
            title: null,
            x: 4,
            y: 5,
            imageKey: stepPictureKey('s1', saved!.id),
            createdAt: new Date(1000),
        })
        expect(rows[0]!.imageKey).toBe(`sessions/s1/steps/${saved!.id}.jpg`)
        expect(objects.get(rows[0]!.imageKey!)).toEqual(JPEG)
        // the fast copy holds the same step
        const cached = JSON.parse(redis.lists.get(browserStepsKey('s1'))![0]!)
        expect(cached).toMatchObject({ id: saved!.id, toolCallId: 'call-1', hasPicture: true })
    })

    it('reads the picture from a data url when no bytes are given', async () => {
        const { store, objects } = memoryStore()
        await recordBrowserStep({
            redis: memoryRedis(),
            sessionId: 's1',
            step: {
                action: 'screenshot',
                label: 'Took a screenshot',
                url: 'http://a/',
                title: 'A',
                at: 1,
            },
            screenshot: jpegUrl,
            store,
        })
        expect(Array.from(objects.values())).toEqual([JPEG])
    })

    it(`keeps ${COMPUTER_STEP_MAX_PER_SESSION} steps a session; the oldest go with their pictures`, async () => {
        const { store, rows, objects } = memoryStore()
        const ids: string[] = []
        for (let i = 0; i < COMPUTER_STEP_MAX_PER_SESSION + 5; i++) {
            const saved = await recordBrowserStep({
                redis: {},
                sessionId: 's1',
                step: { action: 'click', label: `Clicked ${i}`, url: '', title: '', at: i },
                screenshotBytes: JPEG,
                store,
            })
            ids.push(saved!.id)
        }
        // another session is not touched
        await recordBrowserStep({
            redis: {},
            sessionId: 's2',
            step: { action: 'click', label: 'other', url: '', title: '', at: 0 },
            screenshotBytes: JPEG,
            store,
        })
        const mine = rows.filter((row) => row.sessionId === 's1')
        expect(mine).toHaveLength(COMPUTER_STEP_MAX_PER_SESSION)
        expect(mine[0]!.label).toBe('Clicked 5')
        for (const old of ids.slice(0, 5)) {
            expect(objects.has(stepPictureKey('s1', old))).toBe(false)
        }
        expect(objects.has(stepPictureKey('s1', ids[5]!))).toBe(true)
        expect(objects.size).toBe(COMPUTER_STEP_MAX_PER_SESSION + 1)
    })

    it('keeps the step without a picture when the file store fails', async () => {
        const { store, rows } = memoryStore({ failPut: true })
        const saved = await recordBrowserStep({
            redis: {},
            sessionId: 's1',
            step: { action: 'click', label: 'Clicked', url: '', title: '', at: 1 },
            screenshotBytes: JPEG,
            store,
        })
        expect(saved?.hasPicture).toBe(false)
        expect(rows[0]!.imageKey).toBeNull()
    })

    it('does not keep a picture that is too large, nor a broken one', async () => {
        const { store, rows, objects } = memoryStore()
        await recordBrowserStep({
            redis: {},
            sessionId: 's1',
            step: { action: 'click', label: 'big', url: '', title: '', at: 1 },
            screenshotBytes: new Uint8Array(STEP_PICTURE_MAX_BYTES + 1),
            store,
        })
        await recordBrowserStep({
            redis: {},
            sessionId: 's1',
            step: { action: 'click', label: 'broken', url: '', title: '', at: 2 },
            screenshot: 'data:text/html;base64,PGI+',
            store,
        })
        expect(rows.map((row) => row.imageKey)).toEqual([null, null])
        expect(objects.size).toBe(0)
    })

    it('still keeps the Redis copy when the database refuses the row', async () => {
        const redis = memoryRedis()
        const { store, objects } = memoryStore({ failCreate: true })
        const saved = await recordBrowserStep({
            redis,
            sessionId: 's1',
            step: { action: 'click', label: 'Clicked', url: '', title: '', at: 1 },
            screenshot: jpegUrl,
            store,
        })
        expect(saved?.hasPicture).toBe(true)
        expect(redis.keys.get(browserStepShotKey('s1', saved!.id))).toBe(jpegUrl)
        // the row goes first: no bytes are written for a session that is gone
        expect(objects.size).toBe(0)
    })

    it('returns null when neither the database nor Redis takes the step', async () => {
        const { store } = memoryStore({ failCreate: true })
        expect(
            await recordBrowserStep({
                redis: {},
                sessionId: 's1',
                step: { action: 'click', label: 'x', url: '', title: '', at: 0 },
                store,
            })
        ).toBeNull()
    })

    it('keeps the screen awake on agent steps, not on the sleep picture', async () => {
        const touched: string[] = []
        screenSleep.use({
            touch: (sessionId) => touched.push(sessionId),
            forget: () => undefined,
            pending: () => [],
            stop: () => undefined,
        })
        try {
            const step = { action: 'click', label: 'x', url: '', title: '', at: 0 }
            await recordBrowserStep({ redis: {}, sessionId: 'a', step, store: memoryStore().store })
            await recordBrowserStep({
                redis: {},
                sessionId: 'b',
                step,
                store: memoryStore().store,
                activity: false,
            })
            expect(touched).toEqual(['a'])
        } finally {
            screenSleep.use(null)
        }
        // with no sleeper (tests, the CLI) a touch does nothing
        expect(() => screenSleep.touch('a')).not.toThrow()
    })
})
