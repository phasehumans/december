import { diffRefreshChannel } from '@december/shared'
import { describe, expect, it, mock } from 'bun:test'

import { DIFF_REFRESH_PATTERN, startDiffRefresh } from '../../src/diff-refresh'

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

const subscriber = () => {
    let onMessage: (pattern: string, channel: string, message: string) => void = () => {}
    const patterns: string[] = []
    return {
        patterns,
        status: 'ready',
        psubscribe: async (pattern: string) => patterns.push(pattern),
        on: (event: string, handler: any) => {
            if (event === 'pmessage') onMessage = handler
        },
        send: (channel: string) => onMessage(DIFF_REFRESH_PATTERN, channel, '{}'),
    }
}

describe('startDiffRefresh', () => {
    it('reads the diff of the session again when the server asks', async () => {
        const redis = subscriber()
        const sandbox = { id: 'sandbox' }
        const readDiff = mock(async () => null)
        startDiffRefresh({ redis, getSandbox: async () => sandbox, readDiff })
        await settle()
        expect(redis.patterns).toEqual([DIFF_REFRESH_PATTERN])

        redis.send(diffRefreshChannel('s1'))
        redis.send('session_events:s2')
        await settle()
        expect(readDiff.mock.calls).toEqual([['s1', sandbox]] as never)
    })

    it('does nothing when the computer is paused, and a failed read does not throw', async () => {
        const redis = subscriber()
        const readDiff = mock(async () => null)
        startDiffRefresh({ redis, getSandbox: async () => null, readDiff })
        redis.send(diffRefreshChannel('s1'))
        await settle()
        expect(readDiff).not.toHaveBeenCalled()

        const failing = subscriber()
        startDiffRefresh({
            redis: failing,
            getSandbox: async () => {
                throw new Error('gone')
            },
            readDiff,
        })
        failing.send(diffRefreshChannel('s1'))
        await settle()
        expect(readDiff).not.toHaveBeenCalled()
    })
})
