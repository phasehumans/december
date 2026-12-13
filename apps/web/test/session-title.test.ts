import { describe, expect, it } from 'bun:test'

import { readSessionTitleEvent, withSessionTitle } from '../src/features/sessions/lib/sessionTitle'

describe('the worker names a session (SessionTitle)', () => {
    it('reads only the event of this session', () => {
        const event = { type: 'SessionTitle', sessionId: 's1', title: ' Fix ports crash ' }
        expect(readSessionTitleEvent(event, 's1')).toBe('Fix ports crash')
        expect(readSessionTitleEvent(event, 's2')).toBeNull()
        expect(readSessionTitleEvent({ type: 'AgentEnd', sessionId: 's1' }, 's1')).toBeNull()
        expect(readSessionTitleEvent({ ...event, title: '  ' }, 's1')).toBeNull()
        expect(readSessionTitleEvent(null, 's1')).toBeNull()
    })

    it('changes the title in every list shape and leaves other sessions alone', () => {
        const a = { id: 's1', title: 'The computer tab crashes...' }
        const b = { id: 's2', title: 'Other' }
        expect(withSessionTitle([a, b], 's1', 'New')).toEqual([{ ...a, title: 'New' }, b])
        expect(withSessionTitle({ sessions: [a, b], total: 2 }, 's1', 'New')).toEqual({
            sessions: [{ ...a, title: 'New' }, b],
            total: 2,
        })
        expect(
            withSessionTitle({ pages: [{ sessions: [b] }, { sessions: [a] }] }, 's1', 'New')
        ).toEqual({ pages: [{ sessions: [b] }, { sessions: [{ ...a, title: 'New' }] }] })
        expect(withSessionTitle(undefined, 's1', 'New')).toBeUndefined()
        const counts = { all: 3 }
        expect(withSessionTitle(counts, 's1', 'New')).toBe(counts)
    })
})
