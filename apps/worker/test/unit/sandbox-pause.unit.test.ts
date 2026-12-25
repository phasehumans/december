import { prisma } from '@december/database'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { E2BSandboxService } from '../../src/e2b-sandbox.service'
import { runSandboxPause } from '../../src/sandbox-pause'
import { ScreenService } from '../../src/screen.service'

import type { SandboxPauseDeps } from '../../src/sandbox-pause'

const SANDBOX = 'sb-pause-retry'

const fails = () => {
    throw new Error('E2B is down')
}

/** a redis that holds nothing: the session has no screen to stop */
const emptyRedis = () => ({
    get: async () => null,
    mget: async (...keys: string[]) => keys.map(() => null),
    set: async () => 'OK',
    del: async () => 0,
    expire: async () => 1,
    publish: async () => 1,
})

describe('the pause of a computer that fails at E2B (#681)', () => {
    let userId = ''
    let sessionId = ''
    let log: string[] = []
    let markOwner: string | null = null

    /** the real pauseSandbox over a fake E2B. each entry of `pauses` is one answer of E2B */
    const setup = (pauses: Array<() => unknown>): SandboxPauseDeps => {
        const left = [...pauses]
        E2BSandboxService.setMockClient({
            pauseById: async (sandboxId: string) => {
                log.push(`pause ${sandboxId}`)
                return left.shift()?.()
            },
        })
        return {
            pause: E2BSandboxService.pauseSandbox,
            readSandbox: E2BSandboxService.readSandboxState,
            readMarkOwner: async () => markOwner,
            sleep: async (ms) => {
                log.push(`wait ${ms}`)
            },
        }
    }

    const savedStatus = async () =>
        (await prisma.session.findUnique({ where: { id: sessionId } }))?.sandboxStatus

    beforeEach(async () => {
        log = []
        markOwner = null
        E2BSandboxService.resetMockClient()
        ScreenService.resetForTesting()
        ScreenService.setMockRedis(emptyRedis() as any)
        const user = await prisma.user.create({
            data: { email: `pause-retry-${Date.now()}-${Math.random()}@example.com`, name: 'P' },
        })
        const session = await prisma.session.create({
            data: { userId: user.id, title: 't', vmId: SANDBOX, sandboxStatus: 'RUNNING' },
        })
        userId = user.id
        sessionId = session.id
    })

    afterEach(async () => {
        E2BSandboxService.resetMockClient()
        ScreenService.resetForTesting()
        await prisma.session.deleteMany({ where: { userId } })
        await prisma.user.delete({ where: { id: userId } })
    })

    it('a pause that works: one call, the session is saved as paused', async () => {
        const deps = setup([() => true])

        expect(await runSandboxPause({ sessionId, sandboxId: SANDBOX }, deps)).toEqual({
            status: 'PAUSED',
        })
        expect(log).toEqual([`pause ${SANDBOX}`])
        expect(await savedStatus()).toBe('PAUSED')
    })

    it('a pause that fails one time is tried again, and the session is saved as paused', async () => {
        const deps = setup([fails, () => true])

        expect(await runSandboxPause({ sessionId, sandboxId: SANDBOX }, deps)).toEqual({
            status: 'PAUSED',
        })
        expect(log).toEqual([`pause ${SANDBOX}`, 'wait 2000', `pause ${SANDBOX}`])
        expect(await savedStatus()).toBe('PAUSED')
    })

    it('after three tries the job fails, and the session stays as running', async () => {
        const deps = setup([fails, fails, fails, () => true])

        await expect(runSandboxPause({ sessionId, sandboxId: SANDBOX }, deps)).rejects.toThrow(
            `could not pause sandbox ${SANDBOX}`
        )
        expect(log).toEqual([
            `pause ${SANDBOX}`,
            'wait 2000',
            `pause ${SANDBOX}`,
            'wait 5000',
            `pause ${SANDBOX}`,
        ])
        // the computer still runs: the idle sweeper finds the session and pauses it later
        expect(await savedStatus()).toBe('RUNNING')
    })

    it('no new try when a run holds the session by then', async () => {
        const deps = setup([fails, () => true])
        deps.sleep = async () => {
            markOwner = 'run-2'
        }

        expect(await runSandboxPause({ sessionId, sandboxId: SANDBOX }, deps)).toEqual({
            status: 'SKIPPED',
            reason: 'the session is in use again',
        })
        expect(log).toEqual([`pause ${SANDBOX}`])
        expect(await savedStatus()).toBe('RUNNING')
    })

    it('no new try when the session has another computer by then', async () => {
        const deps = setup([fails, () => true])
        deps.sleep = async () => {
            await prisma.session.update({ where: { id: sessionId }, data: { vmId: 'sb-new' } })
        }

        expect((await runSandboxPause({ sessionId, sandboxId: SANDBOX }, deps)).status).toBe(
            'SKIPPED'
        )
        expect(log).toEqual([`pause ${SANDBOX}`])
    })

    it('no new try when the session was paused or stopped by then', async () => {
        const deps = setup([fails, () => true])
        deps.sleep = async () => {
            await prisma.session.update({
                where: { id: sessionId },
                data: { sandboxStatus: 'PAUSED' },
            })
        }

        expect((await runSandboxPause({ sessionId, sandboxId: SANDBOX }, deps)).status).toBe(
            'SKIPPED'
        )
        expect(log).toEqual([`pause ${SANDBOX}`])
    })
})
