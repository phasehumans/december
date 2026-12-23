import { SANDBOX_STOP_RETRY } from '@december/shared/queue'
import { Queue, Worker } from 'bullmq'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import Redis from 'ioredis'

import { E2BSandboxService } from '../../src/e2b-sandbox.service'
import { lostSandboxLine, runSandboxStop } from '../../src/sandbox-stop'

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379'
const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

// #673: the retries of the real queue, on a queue of its own. only redis, no database
describe('a sandbox stop on the queue', () => {
    let redis: Redis
    let queue: Queue
    let worker: Worker
    const stopped: string[] = []
    const failures: Array<{ id?: string; line: string | null }> = []

    beforeAll(() => {
        redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null })
        const connection = redis as any
        queue = new Queue(`test_stop_${stamp}`, { connection })
        worker = new Worker(
            queue.name,
            async ({ data }) =>
                runSandboxStop(
                    { sessionId: data.sessionId, sandboxId: data.sandboxId, backup: false },
                    {
                        backUp: async () => undefined,
                        destroy: E2BSandboxService.destroySandbox,
                        // the session row is gone
                        readSandboxId: async () => null,
                        sayStopped: async (sessionId) => {
                            stopped.push(sessionId)
                        },
                    }
                ),
            { connection }
        )
        worker.on('failed', (job) => failures.push({ id: job?.id, line: lostSandboxLine(job) }))
    })

    afterEach(() => E2BSandboxService.resetMockClient())

    afterAll(async () => {
        await worker.close()
        await queue.obliterate({ force: true })
        await queue.close()
        await redis.quit()
    })

    const runStop = async (sessionId: string) => {
        const job = await queue.add(
            'sandbox_control',
            {
                taskType: 'sandbox_control',
                action: 'stop',
                sessionId,
                sandboxId: `sb-${sessionId}`,
            },
            // the same attempts, with a wait that a test can sit out
            { ...SANDBOX_STOP_RETRY, backoff: { ...SANDBOX_STOP_RETRY.backoff, delay: 20 } }
        )
        const deadline = Date.now() + 10_000
        while (Date.now() < deadline) {
            const state = await job.getState()
            if (state === 'completed' || state === 'failed') return { id: job.id, state }
            await new Promise((resolve) => setTimeout(resolve, 20))
        }
        throw new Error('the job did not end')
    }

    it('fails once, then stops the sandbox by the id in the job', async () => {
        const killed: string[] = []
        E2BSandboxService.setMockClient({
            killById: async (sandboxId: string) => {
                killed.push(sandboxId)
                if (killed.length === 1) throw new Error('E2B is down')
            },
        })

        const { id, state } = await runStop('retry')

        expect(state).toBe('completed')
        expect(killed).toEqual(['sb-retry', 'sb-retry'])
        expect(stopped).toEqual(['retry'])
        // the first failure is not the last attempt: no line about a lost sandbox
        expect(failures.filter((f) => f.id === id).map((f) => f.line)).toEqual([null])
    }, 15_000)

    it('gives up after 3 attempts, and names the sandbox once', async () => {
        let kills = 0
        E2BSandboxService.setMockClient({
            killById: async () => {
                kills += 1
                throw new Error('E2B is down')
            },
        })

        const { id, state } = await runStop('lost')

        expect(state).toBe('failed')
        expect(kills).toBe(3)
        expect(stopped).not.toContain('lost')
        // the event of the last attempt comes right after the state
        await new Promise((resolve) => setTimeout(resolve, 50))
        const lines = failures.filter((f) => f.id === id).map((f) => f.line)
        expect(lines).toEqual([null, null, expect.stringContaining('sb-lost')])
    }, 15_000)
})
