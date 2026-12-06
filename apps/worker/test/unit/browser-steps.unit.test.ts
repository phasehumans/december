import { describe, expect, it } from 'bun:test'

import {
    BROWSER_STEP_LIMIT,
    browserStepLabel,
    browserStepShotKey,
    browserStepsKey,
    recordBrowserStep,
    shortUrl,
} from '../../src/browser-steps'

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
            })
        ).toBeNull()
    })
})
