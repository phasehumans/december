import { describe, expect, it } from 'bun:test'

import { runInStartPlace } from '../../src/start-place'

describe('the start places of a worker', () => {
    it('a job that never waits gives its own result or error', async () => {
        const onLeft = () => {
            throw new Error('the job did not leave its place')
        }
        expect(await runInStartPlace({ work: async () => 'done', onLeft })).toBe('done')
        const error = await runInStartPlace({
            work: async () => {
                throw new Error('boom')
            },
            onLeft,
        }).catch((e: unknown) => e)
        expect((error as Error).message).toBe('boom')
    })

    it('a job that waits gives its place back at once, and its work goes on', async () => {
        let finish: (value: string) => void = () => {}
        let work: Promise<string> | null = null
        const result = await runInStartPlace<string>({
            work: async (leavePlace) => {
                leavePlace()
                return new Promise<string>((resolve) => {
                    finish = resolve
                })
            },
            onLeft: (running) => {
                work = running
            },
        })
        expect(result).toEqual({ status: 'WAITING' })
        finish('got its computer')
        expect(await work!).toBe('got its computer')
    })
})
