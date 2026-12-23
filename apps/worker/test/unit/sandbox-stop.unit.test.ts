import { afterEach, describe, expect, it } from 'bun:test'

import { E2BSandboxService } from '../../src/e2b-sandbox.service'
import { lostSandboxLine, runSandboxStop } from '../../src/sandbox-stop'

import type { SandboxStopDeps } from '../../src/sandbox-stop'

/** the real destroySandbox over a fake E2B. the row of the session has computer `row` */
const setup = (data: { kills: Array<() => unknown>; row: string | null }) => {
    const log: string[] = []
    const kills = [...data.kills]
    E2BSandboxService.setMockClient({
        killById: async (sandboxId: string) => {
            log.push(`kill ${sandboxId}`)
            return kills.shift()?.()
        },
    })
    const deps: SandboxStopDeps = {
        backUp: async ({ sandboxId }) => log.push(`backup ${sandboxId}`),
        destroy: E2BSandboxService.destroySandbox,
        readSandboxId: async () => data.row,
        sayStopped: async (sessionId) => {
            log.push(`stopped ${sessionId}`)
        },
    }
    return { deps, log }
}
const fails = () => {
    throw new Error('E2B is down')
}
const job = { sessionId: 's1', sandboxId: 'sb-1', backup: false }

describe('the stop of a computer (#673)', () => {
    afterEach(() => E2BSandboxService.resetMockClient())

    it('a kill that works: the session is told', async () => {
        const { deps, log } = setup({ kills: [() => true], row: 'sb-1' })

        expect(await runSandboxStop(job, deps)).toEqual({ status: 'STOPPED' })
        expect(log).toEqual(['kill sb-1', 'stopped s1'])
    })

    it('a kill that fails: the job fails, and nothing says stopped', async () => {
        const { deps, log } = setup({ kills: [fails], row: 'sb-1' })

        await expect(runSandboxStop(job, deps)).rejects.toThrow('could not stop sandbox sb-1')
        expect(log).toEqual(['kill sb-1'])
    })

    it('the second try works after the session row is gone', async () => {
        const { deps, log } = setup({ kills: [fails, () => true], row: null })

        await expect(runSandboxStop(job, deps)).rejects.toThrow()
        expect(await runSandboxStop(job, deps)).toEqual({ status: 'STOPPED' })
        expect(log).toEqual(['kill sb-1', 'kill sb-1', 'stopped s1'])
    })

    it('a computer that E2B does not know counts as stopped', async () => {
        // the SDK gives false for a 404, it does not throw
        const { deps, log } = setup({ kills: [() => false], row: 'sb-1' })

        expect(await runSandboxStop(job, deps)).toEqual({ status: 'STOPPED' })
        expect(log).toEqual(['kill sb-1', 'stopped s1'])
    })

    it('backs up first, and only when asked', async () => {
        const { deps, log } = setup({ kills: [() => true], row: 'sb-1' })
        await runSandboxStop({ ...job, backup: true }, deps)
        expect(log).toEqual(['backup sb-1', 'kill sb-1', 'stopped s1'])
    })

    it('a session that got a new computer before the retry is not marked as stopped', async () => {
        const { deps, log } = setup({ kills: [() => true], row: 'sb-2' })

        expect(await runSandboxStop(job, deps)).toEqual({ status: 'STOPPED' })
        expect(log).toEqual(['kill sb-1'])
    })
})

describe('the log of a stop that failed for good', () => {
    const data = {
        taskType: 'sandbox_control',
        action: 'stop',
        sandboxId: 'sb-1',
        sessionId: 's1',
    }

    it('names the sandbox after the last attempt only', () => {
        expect(lostSandboxLine({ data, finishedOn: Date.now() })).toContain('sb-1')
        expect(lostSandboxLine({ data })).toBeNull()
    })

    it('says nothing about other jobs', () => {
        const finishedOn = Date.now()
        expect(lostSandboxLine({ data: { ...data, action: 'pause' }, finishedOn })).toBeNull()
        expect(lostSandboxLine({ data: { taskType: 'run_agent' }, finishedOn })).toBeNull()
        expect(lostSandboxLine(undefined)).toBeNull()
    })
})
