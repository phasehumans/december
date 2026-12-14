import { machineCancelKey, machineStartingKey, seenPortsKey } from '@december/shared'
import { describe, expect, it } from 'bun:test'

import {
    START_FAILED_WORDS,
    readPreviousStatus,
    runMachineStart,
    waitForMachineStart,
} from '../../src/machine-start'
import { rememberSeenPorts } from '../../src/seen-ports'

import type { MachineStartDeps, MachineStartJob } from '../../src/machine-start'

const SESSION = 'session-1'

/** a Redis with what the start reads: get, getdel, del, exists, set */
const fakeRedis = (initial: Record<string, string> = {}) => {
    const values: Record<string, string> = { ...initial }
    return {
        values,
        status: 'ready',
        get: async (key: string) => values[key] ?? null,
        getdel: async (key: string) => {
            const value = values[key] ?? null
            delete values[key]
            return value
        },
        del: async (...keys: string[]) => {
            for (const key of keys) delete values[key]
            return keys.length
        },
        exists: async (key: string) => (key in values ? 1 : 0),
        set: async (key: string, value: string) => {
            values[key] = value
            return 'OK'
        },
    }
}

/** the sandbox work, kept as calls */
const fakeDeps = (
    options: {
        redis?: ReturnType<typeof fakeRedis>
        wake?: 'RUNNING' | 'GONE' | 'SKIPPED' | 'FAILED'
        /** the old sandbox is still on E2B */
        stillThere?: boolean
        provisionFails?: boolean
        /** runs while the sandbox starts (a Cancel that comes during it) */
        during?: () => void
    } = {}
) => {
    const redis = options.redis ?? fakeRedis({ [machineStartingKey(SESSION)]: '1' })
    const calls: Array<{ name: string; data?: any }> = []
    const deps: MachineStartDeps = {
        redis: () => redis as any,
        wake: async (data) => {
            calls.push({ name: 'wake', data })
            options.during?.()
            const status = options.wake ?? 'RUNNING'
            return status === 'RUNNING' ? { status, sandboxId: 'sbx-woken' } : { status }
        },
        reserveSlot: async (data) => {
            calls.push({ name: 'reserveSlot', data })
            return { toPause: [{ sessionId: 'other', vmId: 'sbx-other' }] }
        },
        provision: async (data) => {
            calls.push({ name: 'provision', data })
            options.during?.()
            if (options.provisionFails) throw new Error('E2B is down')
            return { sandboxId: 'sbx-new', isMock: false }
        },
        pause: async (data) => {
            calls.push({ name: 'pause', data })
            return true
        },
        stillThere: async (data) => {
            calls.push({ name: 'stillThere', data })
            return options.stillThere ?? false
        },
        saveSession: async (data) => {
            calls.push({ name: 'saveSession', data })
        },
        emit: async (data) => {
            calls.push({ name: 'emit', data: data.event })
        },
    }
    return { deps, calls, redis }
}

const job = (fields: Partial<MachineStartJob> = {}): MachineStartJob => ({
    action: 'start',
    sessionId: SESSION,
    userId: 'user-1',
    sandboxId: null,
    previousStatus: null,
    secrets: [{ key: 'A', value: 'b' }],
    ...fields,
})

const names = (calls: Array<{ name: string }>) => calls.map((call) => call.name)

// AS2-B, AS1-B: the computer started or woken from the Computer tab, without a prompt
describe('runMachineStart', () => {
    it('makes a new sandbox for a session with no machine, with no run', async () => {
        const { deps, calls, redis } = fakeDeps()
        const result = await runMachineStart(job(), deps)

        expect(result).toEqual({ status: 'RUNNING', sandboxId: 'sbx-new' })
        // the slot first: the least recently used idle computer pauses
        expect(names(calls)).toEqual(['reserveSlot', 'pause', 'provision', 'saveSession', 'emit'])
        expect(calls[2]!.data).toEqual({
            sessionId: SESSION,
            userId: 'user-1',
            secrets: [{ key: 'A', value: 'b' }],
            withoutRun: true,
        })
        // it runs, and no agent works in it
        expect(calls[3]!.data.fields).toEqual({
            vmId: 'sbx-new',
            vmStatus: 'STOPPED',
            sandboxStatus: 'RUNNING',
        })
        expect(calls[4]!.data).toEqual({ type: 'SandboxStatus', sandboxStatus: 'RUNNING' })
        // the start is over: Cancel no longer applies
        expect(redis.values[machineStartingKey(SESSION)]).toBeUndefined()
    })

    it('wakes a paused one, and makes a new one when it is gone', async () => {
        const woken = fakeDeps()
        const result = await runMachineStart(
            job({ sandboxId: 'sbx-old', previousStatus: 'PAUSED' }),
            woken.deps
        )
        expect(result).toEqual({ status: 'RUNNING', sandboxId: 'sbx-woken' })
        expect(names(woken.calls)).toEqual(['wake'])

        const gone = fakeDeps({ wake: 'GONE' })
        const again = await runMachineStart(
            job({ sandboxId: 'sbx-old', previousStatus: 'PAUSED' }),
            gone.deps
        )
        expect(again.status).toBe('RUNNING')
        expect(names(gone.calls)).toContain('provision')
    })

    // a session got a new empty sandbox while its own, with the files, was still paused
    it('a wake that fails while the sandbox is still there never makes a new one', async () => {
        for (const action of ['start', 'resume'] as const) {
            const { deps, calls } = fakeDeps({ wake: 'FAILED' })
            const result = await runMachineStart(
                job({ action, sandboxId: 'sbx-old', previousStatus: 'PAUSED' }),
                deps
            )
            expect(result).toEqual({ status: 'FAILED' })
            expect(names(calls)).not.toContain('provision')
        }
    })

    it('Start on a stopped session wakes its sandbox when it is still on E2B', async () => {
        const there = fakeDeps({ stillThere: true })
        const result = await runMachineStart(
            job({ sandboxId: 'sbx-old', previousStatus: 'STOPPED' }),
            there.deps
        )
        expect(result).toEqual({ status: 'RUNNING', sandboxId: 'sbx-woken' })
        expect(names(there.calls)).toEqual(['stillThere', 'wake'])

        const gone = fakeDeps({ stillThere: false })
        const fresh = await runMachineStart(
            job({ sandboxId: 'sbx-old', previousStatus: 'STOPPED' }),
            gone.deps
        )
        expect(fresh).toEqual({ status: 'RUNNING', sandboxId: 'sbx-new' })
        expect(names(gone.calls)).toContain('provision')
        expect(names(gone.calls)).not.toContain('wake')
    })

    it('a resume only wakes: a gone sandbox stays stopped', async () => {
        const { deps, calls } = fakeDeps({ wake: 'GONE' })
        const result = await runMachineStart(
            job({ action: 'resume', sandboxId: 'sbx-old', previousStatus: 'PAUSED' }),
            deps
        )
        expect(result).toEqual({ status: 'GONE' })
        expect(names(calls)).toEqual(['wake'])
    })

    it('a cancel before the start puts the status back and starts nothing', async () => {
        const redis = fakeRedis({
            [machineStartingKey(SESSION)]: '1',
            [machineCancelKey(SESSION)]: '1',
        })
        const { deps, calls } = fakeDeps({ redis })
        const result = await runMachineStart(job({ previousStatus: 'STOPPED' }), deps)
        expect(result).toEqual({ status: 'CANCELLED' })
        expect(names(calls)).toEqual(['saveSession', 'emit'])
        expect(calls[0]!.data).toEqual({
            sessionId: SESSION,
            fields: { sandboxStatus: 'STOPPED' },
            onlyWhileStarting: true,
        })
        expect(calls[1]!.data).toEqual({ type: 'SandboxStatus', sandboxStatus: 'STOPPED' })
        expect(redis.values[machineCancelKey(SESSION)]).toBeUndefined()
        expect(redis.values[machineStartingKey(SESSION)]).toBeUndefined()
    })

    it('a cancel during the wake pauses the computer once it is up', async () => {
        const redis = fakeRedis({ [machineStartingKey(SESSION)]: '1' })
        const { deps, calls } = fakeDeps({
            redis,
            during: () => {
                redis.values[machineCancelKey(SESSION)] = '1'
            },
        })
        const result = await runMachineStart(
            job({ action: 'resume', sandboxId: 'sbx-old', previousStatus: 'PAUSED' }),
            deps
        )
        expect(result).toEqual({ status: 'CANCELLED', sandboxId: 'sbx-woken' })
        expect(calls.at(-1)).toEqual({
            name: 'pause',
            data: { sessionId: SESSION, sandboxId: 'sbx-woken' },
        })
    })

    it('a start that fails says so on the tab, with no run failure', async () => {
        const { deps, calls, redis } = fakeDeps({ provisionFails: true })
        const result = await runMachineStart(job(), deps)
        expect(result).toEqual({ status: 'FAILED' })
        const saved = calls.filter((call) => call.name === 'saveSession').at(-1)
        expect(saved!.data.fields).toEqual({ vmStatus: 'STOPPED', sandboxStatus: 'STOPPED' })
        expect(calls.at(-1)).toEqual({
            name: 'emit',
            data: { type: 'SandboxStatus', sandboxStatus: 'STOPPED', error: START_FAILED_WORDS },
        })
        expect(redis.values[machineStartingKey(SESSION)]).toBeUndefined()
    })

    it('a wake that is skipped puts the status back', async () => {
        const { deps, calls } = fakeDeps({ wake: 'SKIPPED' })
        const result = await runMachineStart(
            job({ action: 'resume', sandboxId: 'mock-1', previousStatus: 'PAUSED' }),
            deps
        )
        expect(result).toEqual({ status: 'SKIPPED' })
        expect(calls[1]!.data.fields).toEqual({ sandboxStatus: 'PAUSED' })
    })

    it('reads only real statuses from the job', () => {
        expect(readPreviousStatus('PAUSED')).toBe('PAUSED')
        expect(readPreviousStatus('nope')).toBeNull()
        expect(readPreviousStatus(undefined)).toBeNull()
    })
})

describe('waitForMachineStart', () => {
    it('waits while the tab starts the computer, then lets the prompt go on', async () => {
        const redis = fakeRedis({ [machineStartingKey(SESSION)]: '1' })
        setTimeout(() => {
            delete redis.values[machineStartingKey(SESSION)]
        }, 30)
        const waited = await waitForMachineStart({
            redis: redis as any,
            sessionId: SESSION,
            pollMs: 10,
        })
        expect(waited).toBe(true)
        expect(
            await waitForMachineStart({ redis: redis as any, sessionId: SESSION, pollMs: 10 })
        ).toBe(false)
    })

    it('stops waiting at its limit, and never waits without Redis', async () => {
        const redis = fakeRedis({ [machineStartingKey(SESSION)]: '1' })
        const started = Date.now()
        await waitForMachineStart({
            redis: redis as any,
            sessionId: SESSION,
            pollMs: 10,
            timeoutMs: 50,
        })
        expect(Date.now() - started).toBeLessThan(1000)
        expect(await waitForMachineStart({ redis: null, sessionId: SESSION })).toBe(false)
    })
})

// G4: the ports seen in the sandbox, for the ⋯ menu's "not running" rows
describe('rememberSeenPorts', () => {
    it('keeps the app ports seen, newest first, never the sandbox own ports', async () => {
        const redis = fakeRedis({ [seenPortsKey(SESSION)]: '[3000]' })
        const kept = await rememberSeenPorts({
            redis: redis as any,
            sessionId: SESSION,
            ports: [5173, 6080],
        })
        expect(kept).toEqual([5173, 3000])
        expect(JSON.parse(redis.values[seenPortsKey(SESSION)]!)).toEqual([5173, 3000])
        expect(await rememberSeenPorts({ redis: null, sessionId: SESSION, ports: [1] })).toEqual([])
    })
})
