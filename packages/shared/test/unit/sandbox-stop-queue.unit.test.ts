import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { AGENT_JOB_RETENTION, enqueueJob, enqueueSandboxStop, setAgentQueue } from '../../src/queue'

// #673: a kill that failed at E2B is tried again, a run never starts twice
describe('the retries of the agent queue', () => {
    let added: any[][] = []

    beforeEach(() => {
        added = []
        setAgentQueue({
            add: async (...args: any[]) => {
                added.push(args)
                return { id: 'job-1' }
            },
        } as any)
    })
    afterEach(() => setAgentQueue(null))

    it('a stop is tried 3 times, with a longer wait each time', async () => {
        await enqueueSandboxStop({ sessionId: 's1', sandboxId: 'sb-1' })

        expect(added).toEqual([
            [
                'sandbox_control',
                {
                    taskType: 'sandbox_control',
                    action: 'stop',
                    sessionId: 's1',
                    sandboxId: 'sb-1',
                },
                { attempts: 3, backoff: { type: 'exponential', delay: 5000 } },
            ],
        ])
    })

    it('a stop of a session that stays asks for a backup', async () => {
        await enqueueSandboxStop({ sessionId: 's1', sandboxId: 'sb-1', backup: true })

        expect(added[0]?.[1].backup).toBe(true)
    })

    it('any other agent job runs once', async () => {
        await enqueueJob('run_agent', { sessionId: 's1' })

        expect(added[0]?.[2]?.attempts).toBeUndefined()
        expect(AGENT_JOB_RETENTION).not.toHaveProperty('attempts')
    })
})
