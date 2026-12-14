import { describe, expect, it } from 'bun:test'

import { CONNECT_RETRY_WAITS_MS, retryUnlessGone } from '../../src/sandbox-connect'

const gone = Object.assign(new Error('Paused sandbox sb-1 not found'), {
    name: 'SandboxNotFoundError',
})
const isGone = (error: unknown) => (error as Error)?.name === 'SandboxNotFoundError'

describe('retryUnlessGone', () => {
    it('gives the result of the first try that works', async () => {
        let calls = 0
        const result = await retryUnlessGone({
            run: async () => {
                calls += 1
                if (calls < 3) throw new Error('socket hang up')
                return 'sandbox'
            },
            isGone,
            waitsMs: [0, 0],
        })

        expect(result).toBe('sandbox')
        expect(calls).toBe(3)
    })

    it('throws at once when the sandbox is gone: no try brings it back', async () => {
        let calls = 0
        await expect(
            retryUnlessGone({
                run: async () => {
                    calls += 1
                    throw gone
                },
                isGone,
                waitsMs: [0, 0],
            })
        ).rejects.toBe(gone)
        expect(calls).toBe(1)
    })

    it('throws the last error when every try fails', async () => {
        let calls = 0
        const retried: number[] = []
        await expect(
            retryUnlessGone({
                run: async () => {
                    calls += 1
                    throw new Error(`timeout ${calls}`)
                },
                isGone,
                waitsMs: [0, 0],
                onRetry: (_error, attempt) => retried.push(attempt),
            })
        ).rejects.toThrow('timeout 3')
        expect(calls).toBe(3)
        expect(retried).toEqual([1, 2])
    })

    it('tries once only with no waits, and three times by default', async () => {
        let calls = 0
        await expect(
            retryUnlessGone({
                run: async () => {
                    calls += 1
                    throw new Error('busy')
                },
                isGone,
                waitsMs: [],
            })
        ).rejects.toThrow('busy')
        expect(calls).toBe(1)
        expect(CONNECT_RETRY_WAITS_MS).toHaveLength(2)
    })
})
