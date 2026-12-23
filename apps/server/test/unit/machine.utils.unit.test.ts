import { describe, expect, it } from 'bun:test'

import { env } from '../../src/env'
import { hasSandboxSlot, maxRunningSandboxes } from '../../src/modules/machine/machine.utils'

import type { LiveSandbox } from '../../src/modules/machine/machine.types'

const working: LiveSandbox = { sandboxStatus: 'RUNNING', vmStatus: 'RUNNING' }
const idle: LiveSandbox = { sandboxStatus: 'RUNNING', vmStatus: 'STOPPED' }
const starting: LiveSandbox = { sandboxStatus: 'STARTING', vmStatus: 'STOPPED' }

// #668: 3 running computers per user
describe('the limit of running computers', () => {
    it('is 3 with no valid env value, and the env key overrides it', () => {
        const saved = env.MAX_CONCURRENT_SESSIONS_PER_USER
        try {
            env.MAX_CONCURRENT_SESSIONS_PER_USER = 0
            expect(maxRunningSandboxes()).toBe(3)
            env.MAX_CONCURRENT_SESSIONS_PER_USER = 7
            expect(maxRunningSandboxes()).toBe(7)
        } finally {
            env.MAX_CONCURRENT_SESSIONS_PER_USER = saved
        }
    })

    it('the 4th start needs an idle computer to pause', () => {
        const slot = (others: LiveSandbox[]) => hasSandboxSlot({ others, maxRunning: 3 })
        expect(slot([working, working])).toBe(true)
        expect(slot([working, working, idle])).toBe(true)
        expect(slot([working, working, working])).toBe(false)
        // one that is still starting cannot be paused
        expect(slot([working, working, starting])).toBe(false)
    })

    it('a user already over the limit needs enough idle ones', () => {
        const slot = (others: LiveSandbox[]) => hasSandboxSlot({ others, maxRunning: 3 })
        expect(slot([idle, idle, working, working, working])).toBe(false)
        expect(slot([idle, idle, idle, working, working])).toBe(true)
    })
})
