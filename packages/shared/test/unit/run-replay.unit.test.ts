import { describe, expect, it } from 'bun:test'

import { eventSeqOf, eventsAfter, runSeqBase } from '../../src/run-replay'

// S2-A: the kept events of a run, for a chat that joins mid-run
describe('run replay', () => {
    it('numbers grow from run to run: a later run starts above an earlier one', () => {
        const first = runSeqBase(Date.UTC(2026, 11, 21, 10, 0, 0))
        const later = runSeqBase(Date.UTC(2026, 11, 21, 10, 0, 1))
        // a run with 999 999 events still ends below the next second's start
        expect(first + 999_999).toBeLessThan(later)
        expect(Number.isSafeInteger(later + 999_999)).toBe(true)
    })

    it('keeps only the events after the number asked for, in order', () => {
        const raw = [
            JSON.stringify({ type: 'TurnStart', seq: 11 }),
            JSON.stringify({ type: 'StreamChunk', content: 'a', seq: 12 }),
            'not json',
            JSON.stringify({ type: 'old', note: 'no number' }),
            JSON.stringify({ type: 'TurnEnd', seq: 13 }),
        ]
        expect(eventsAfter(raw, 11).map((event) => event.seq)).toEqual([12, 13])
        expect(eventsAfter(raw, 0)).toHaveLength(3)
        expect(eventsAfter(raw, 13)).toEqual([])
    })

    it('reads the number of an event, or null', () => {
        expect(eventSeqOf({ seq: 5 })).toBe(5)
        expect(eventSeqOf({ seq: '5' })).toBeNull()
        expect(eventSeqOf(null)).toBeNull()
    })
})
