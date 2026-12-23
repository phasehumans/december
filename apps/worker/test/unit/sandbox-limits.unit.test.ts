import { afterEach, describe, expect, it } from 'bun:test'

import { maxRunningSandboxesPerUser } from '../../src/sandbox-limits'

// #668: 3 running computers per user, the same default as the server
describe('maxRunningSandboxesPerUser', () => {
    const saved = process.env.MAX_CONCURRENT_SESSIONS_PER_USER

    afterEach(() => {
        if (saved === undefined) delete process.env.MAX_CONCURRENT_SESSIONS_PER_USER
        else process.env.MAX_CONCURRENT_SESSIONS_PER_USER = saved
    })

    it('is 3 with no env key, an empty one or a broken one', () => {
        delete process.env.MAX_CONCURRENT_SESSIONS_PER_USER
        expect(maxRunningSandboxesPerUser()).toBe(3)
        process.env.MAX_CONCURRENT_SESSIONS_PER_USER = ''
        expect(maxRunningSandboxesPerUser()).toBe(3)
        process.env.MAX_CONCURRENT_SESSIONS_PER_USER = 'abc'
        expect(maxRunningSandboxesPerUser()).toBe(3)
    })

    it('takes the env key', () => {
        process.env.MAX_CONCURRENT_SESSIONS_PER_USER = '7'
        expect(maxRunningSandboxesPerUser()).toBe(7)
    })
})
