import { describe, expect, it } from 'bun:test'

import {
    DEFAULT_MAX_RUNNING_COMPUTERS,
    MAX_SEEN_PORTS,
    mergeSeenPorts,
    readSeenPorts,
    toAppPorts,
} from '../../src/machine'

it('a user can have 3 running computers by default (#668)', () => {
    expect(DEFAULT_MAX_RUNNING_COMPUTERS).toBe(3)
})

// G4: the app ports of a session, listening now or seen before
describe('seen app ports', () => {
    it('reads the saved ports, and none from a broken value', () => {
        expect(readSeenPorts('[3000,5173]')).toEqual([3000, 5173])
        expect(readSeenPorts('[3000,"x",-1,70000,1.5]')).toEqual([3000])
        expect(readSeenPorts('{')).toEqual([])
        expect(readSeenPorts(null)).toEqual([])
    })

    it('keeps the ports seen now first, without repeats, at most ten', () => {
        expect(mergeSeenPorts({ now: [5173], seen: [3000, 5173] })).toEqual([5173, 3000])
        const many = Array.from({ length: 20 }, (_, i) => 3000 + i)
        expect(mergeSeenPorts({ now: [], seen: many })).toHaveLength(MAX_SEEN_PORTS)
    })

    it('lists the running ports, then the seen ones that do not listen now', () => {
        expect(toAppPorts({ running: [5173, 3000], seen: [8080, 3000, 4000] })).toEqual([
            { port: 5173, running: true },
            { port: 3000, running: true },
            { port: 8080, running: false },
            { port: 4000, running: false },
        ])
        expect(toAppPorts({ running: [], seen: [] })).toEqual([])
    })
})
