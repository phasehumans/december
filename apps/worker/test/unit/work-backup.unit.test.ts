import { describe, expect, it } from 'bun:test'

import { backUpBeforeStop, waitForStoppedRun, waitToPause } from '../../src/work-backup'

describe('waitForStoppedRun', () => {
    it('waits while the stopped run still holds the session, then gives the new owner', async () => {
        const owners: Array<string | null> = ['run-1', 'run-1', null]
        let reads = 0
        const owner = await waitForStoppedRun({
            stoppedRunId: 'run-1',
            readMarkOwner: async () => owners[Math.min(reads++, owners.length - 1)] ?? null,
            pollMs: 1,
        })

        expect(owner).toBeNull()
        expect(reads).toBe(3)
    })

    it('does not wait when the session had no run, or another run holds it', async () => {
        let reads = 0
        const read = async () => {
            reads += 1
            return 'run-2'
        }

        expect(await waitForStoppedRun({ stoppedRunId: null, readMarkOwner: read })).toBe('run-2')
        expect(await waitForStoppedRun({ stoppedRunId: 'run-1', readMarkOwner: read })).toBe(
            'run-2'
        )
        expect(reads).toBe(2)
    })

    it('gives up after the time limit: a run that never ends does not hold the pause', async () => {
        const started = Date.now()
        const owner = await waitForStoppedRun({
            stoppedRunId: 'run-1',
            readMarkOwner: async () => 'run-1',
            timeoutMs: 30,
            pollMs: 5,
        })

        expect(owner).toBe('run-1')
        expect(Date.now() - started).toBeLessThan(2000)
    })
})

describe('waitToPause', () => {
    /** the owners of the run mark, one for each read; the last one stays */
    const owners = (...list: Array<string | null>) => {
        let reads = 0
        return async () => list[Math.min(reads++, list.length - 1)] ?? null
    }
    const pause = (data: Partial<Parameters<typeof waitToPause>[0]>) =>
        waitToPause({
            afterStop: false,
            stoppedRunId: null,
            readMarkOwner: owners(null),
            isRunClosing: async () => false,
            pollMs: 1,
            ...data,
        })

    it('the pause of the Stop button waits for its run, and leaves a new run alone', async () => {
        const stop = { afterStop: true, stoppedRunId: 'run-1' }
        expect(await pause({ ...stop, readMarkOwner: owners('run-1', null) })).toBe(true)
        expect(await pause({ ...stop, readMarkOwner: owners('run-1', 'run-2') })).toBe(false)
    })

    it('another pause waits only while a stopped run pushes its work (#670)', async () => {
        let reads = 0
        const works = async () => {
            reads += 1
            return 'run-1'
        }
        // an admin pauses a computer whose agent works: at once, as before
        expect(await pause({ readMarkOwner: works })).toBe(true)
        expect(reads).toBe(1)

        const closing = { isRunClosing: async () => true }
        expect(await pause({ ...closing, readMarkOwner: owners('run-1', 'run-1', null) })).toBe(
            true
        )
        expect(await pause({ ...closing, readMarkOwner: owners('run-1', 'run-2') })).toBe(false)
    })
})

describe('backUpBeforeStop', () => {
    it('backs up the work in the sandbox it opened', async () => {
        const sandbox = { sandboxId: 'sb-1' }
        const calls: any[] = []
        const done = await backUpBeforeStop({
            sessionId: 'sess-1',
            openSandbox: async () => sandbox,
            backUp: async (data) => {
                calls.push(data)
                return true
            },
        })

        expect(done).toBe(true)
        expect(calls).toEqual([{ sessionId: 'sess-1', sandbox }])
    })

    it('does nothing when the sandbox cannot be reached', async () => {
        let backedUp = false
        const done = await backUpBeforeStop({
            sessionId: 'sess-1',
            openSandbox: async () => null,
            backUp: async () => {
                backedUp = true
                return true
            },
        })

        expect(done).toBe(false)
        expect(backedUp).toBe(false)
    })

    it('never throws, so the stop still happens', async () => {
        expect(
            await backUpBeforeStop({
                sessionId: 'sess-1',
                openSandbox: async () => {
                    throw new Error('e2b is down')
                },
                backUp: async () => true,
            })
        ).toBe(false)
        expect(
            await backUpBeforeStop({
                sessionId: 'sess-1',
                openSandbox: async () => ({}),
                backUp: async () => {
                    throw new Error('push failed')
                },
            })
        ).toBe(false)
    })
})
