import { describe, expect, it } from 'bun:test'

import { chargeOnce, usageEventMetadata } from '../../src/usage-charge'

const duplicate = () => Object.assign(new Error('unique'), { code: 'P2002' })

describe('chargeOnce: one charge for each model call (R7)', () => {
    it('charges once when the first try works', async () => {
        let calls = 0
        expect(await chargeOnce(async () => calls++, 0)).toBe(true)
        expect(calls).toBe(1)
    })

    it('skips a call whose id is already charged', async () => {
        let calls = 0
        const charged = await chargeOnce(async () => {
            calls++
            throw duplicate()
        }, 0)
        expect(charged).toBe(false)
        expect(calls).toBe(1)
    })

    it('tries a failed charge once more', async () => {
        let calls = 0
        const charged = await chargeOnce(async () => {
            calls++
            if (calls === 1) throw new Error('connection reset')
        }, 0)
        expect(charged).toBe(true)
        expect(calls).toBe(2)
    })

    it('a retry that finds the first try saved is not charged again', async () => {
        let calls = 0
        const charged = await chargeOnce(async () => {
            calls++
            if (calls === 1) throw new Error('timeout after commit')
            throw duplicate()
        }, 0)
        expect(charged).toBe(false)
    })

    it('fails when both tries fail', async () => {
        await expect(
            chargeOnce(async () => {
                throw new Error('down')
            }, 0)
        ).rejects.toThrow('down')
    })
})

describe('usageEventMetadata: what a usage row keeps beside its tokens', () => {
    it('keeps the kind, subagent, estimate mark, searches and cache tokens', () => {
        expect(
            usageEventMetadata({
                event: { kind: 'subagent', subagentId: 's1', estimated: true },
                cacheWriteTokens: 10,
                cacheReadTokens: 20,
                webSearches: 2,
            })
        ).toEqual({
            kind: 'subagent',
            subagentId: 's1',
            estimated: true,
            webSearches: 2,
            cacheWriteTokens: 10,
            cacheReadTokens: 20,
        })
    })

    it('the run answer with no cache has nothing to keep', () => {
        expect(
            usageEventMetadata({
                event: { kind: 'agent' },
                cacheWriteTokens: 0,
                cacheReadTokens: 0,
                webSearches: 0,
            })
        ).toBe(null)
    })
})
