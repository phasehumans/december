import { describe, expect, it } from 'bun:test'

import {
    createRfbInputFilter,
    parseScreenWsPath,
    rfbClientMessageLength,
    toScreenMachine,
    toScreenUpstreamUrl,
    toScreenWsPath,
} from '../../src/modules/screen/screen.utils'

const HANDSHAKE = Buffer.concat([
    Buffer.from('RFB 003.008\n', 'latin1'),
    Buffer.from([2]),
    Buffer.alloc(16, 9),
    Buffer.from([1]),
])
const SET_ENCODINGS = Buffer.from([2, 0, 0, 2, 0, 0, 0, 7, 0xff, 0xff, 0xff, 0x21])
const UPDATE = Buffer.from([3, 1, 0, 0, 0, 0, 4, 0, 3, 0])
const KEY = Buffer.from([4, 1, 0, 0, 0, 0, 0, 0x61])
const POINTER = Buffer.from([5, 0, 1, 0, 2, 0])
const CUT = Buffer.concat([Buffer.from([6, 0, 0, 0, 0, 0, 0, 2]), Buffer.from('hi')])
// the extended clipboard: a negative length, its size is the absolute value
const CUT_EXTENDED = Buffer.concat([
    Buffer.from([6, 0, 0, 0, 0xff, 0xff, 0xff, 0xfc]),
    Buffer.from([1, 2, 3, 4]),
])
const XVP_REBOOT = Buffer.from([250, 0, 1, 3])
const FENCE = Buffer.from([248, 0, 0, 0, 0, 0, 0, 1, 2, 7, 7])
const QEMU_KEY = Buffer.from([255, 0, 0, 1, 0, 0, 0, 0x61, 0, 0, 0, 30])
// SetDesktopSize with one screen: 8 bytes, then 16 per screen
const SET_SIZE = Buffer.concat([Buffer.from([251, 0, 5, 0, 3, 0, 1, 0]), Buffer.alloc(16)])

const ready = () => {
    const filter = createRfbInputFilter()
    expect(filter.push(HANDSHAKE).forward).toEqual(HANDSHAKE)
    return filter
}

// TK1-B, IN3-A: the screen is view only, so no input of the browser ever passes
describe('RFB input filter', () => {
    it('passes the handshake and the messages a viewer needs', () => {
        const filter = ready()
        const all = Buffer.concat([SET_ENCODINGS, UPDATE, FENCE])
        const result = filter.push(all)
        expect(result.forward).toEqual(all)
        expect(result.dropped).toBe(0)
    })

    it('always drops keys, pointer, clipboard, screen size and QEMU keys', () => {
        const filter = ready()
        const result = filter.push(
            Buffer.concat([UPDATE, KEY, POINTER, CUT, CUT_EXTENDED, QEMU_KEY, SET_SIZE, FENCE])
        )
        expect(result.forward).toEqual(Buffer.concat([UPDATE, FENCE]))
        expect(result.dropped).toBe(6)
    })

    it('never passes xvp (reboot, shut down)', () => {
        const filter = ready()
        expect(filter.push(XVP_REBOOT).forward).toBeNull()
    })

    it('reads a message split over frames, and the handshake byte by byte', () => {
        const filter = createRfbInputFilter()
        const out: Buffer[] = []
        for (const byte of HANDSHAKE) {
            const result = filter.push(Buffer.from([byte]))
            if (result.forward) out.push(result.forward)
        }
        expect(Buffer.concat(out)).toEqual(HANDSHAKE)

        expect(filter.push(UPDATE.subarray(0, 5)).forward).toBeNull()
        expect(
            filter.push(Buffer.concat([UPDATE.subarray(5), KEY.subarray(0, 2)])).forward
        ).toEqual(UPDATE)
        const rest = filter.push(Buffer.concat([KEY.subarray(2), UPDATE]))
        expect(rest.forward).toEqual(UPDATE)
        expect(rest.dropped).toBe(1)
    })

    it('closes on a stream it cannot read', () => {
        expect(createRfbInputFilter().push(Buffer.from('RFB 003.003\n')).error).toBeDefined()
        expect(createRfbInputFilter().push(Buffer.from('GET / HTTP/1.1\r\n')).error).toBeDefined()

        const tight = createRfbInputFilter()
        expect(
            tight.push(Buffer.concat([HANDSHAKE.subarray(0, 12), Buffer.from([16])])).error
        ).toBe('unsupported security type 16')

        const unknown = ready()
        expect(unknown.push(Buffer.from([77, 0, 0])).error).toBe('unknown RFB message 77')
        // after an error nothing passes
        expect(unknown.push(UPDATE).forward).toBeNull()

        const huge = ready()
        expect(huge.push(Buffer.from([6, 0, 0, 0, 0x7f, 0, 0, 0])).error).toBe(
            'RFB message too large'
        )
    })

    it('knows the length of each message', () => {
        expect(rfbClientMessageLength(Buffer.from([0]))).toBe(20)
        expect(rfbClientMessageLength(SET_ENCODINGS)).toBe(12)
        expect(rfbClientMessageLength(Buffer.from([2, 0]))).toBeNull()
        expect(rfbClientMessageLength(Buffer.from([251, 0, 0, 0, 0, 0, 2, 0]))).toBe(40)
        expect(rfbClientMessageLength(Buffer.from([150]))).toBe(10)
        expect(rfbClientMessageLength(Buffer.from([255, 1, 0, 2]))).toBe(10)
        expect(rfbClientMessageLength(Buffer.from([255, 9]))).toBe(-1)
    })
})

describe('screen paths', () => {
    it('reads the ws path of either mount, with its ticket', () => {
        expect(parseScreenWsPath('/api/v1/session/abc-1/screen/ws?ticket=t1')).toEqual({
            sessionId: 'abc-1',
            ticket: 't1',
        })
        expect(parseScreenWsPath('/api/v1/sessions/abc/screen/ws')).toEqual({
            sessionId: 'abc',
            ticket: null,
        })
        expect(parseScreenWsPath('/socket.io/?EIO=4&transport=websocket')).toBeNull()
        expect(parseScreenWsPath('/api/v1/session/a/b/screen/ws')).toBeNull()
        expect(parseScreenWsPath(undefined)).toBeNull()
    })

    it('writes the ws path and the upstream url', () => {
        expect(toScreenWsPath('s1', 'a+b')).toBe('/api/v1/session/s1/screen/ws?ticket=a%2Bb')
        expect(toScreenUpstreamUrl('6080-abc.e2b.app')).toBe('wss://6080-abc.e2b.app/websockify')
        expect(toScreenUpstreamUrl('https://6080-abc.e2b.app/')).toBe(
            'wss://6080-abc.e2b.app/websockify'
        )
        expect(toScreenUpstreamUrl('ws://127.0.0.1:9')).toBe('ws://127.0.0.1:9')
        // websockify's secret token goes in the query, encoded
        expect(toScreenUpstreamUrl('6080-abc.e2b.app', 'a_b-c')).toBe(
            'wss://6080-abc.e2b.app/websockify?token=a_b-c'
        )
        expect(toScreenUpstreamUrl('ws://127.0.0.1:9', 'x y')).toBe('ws://127.0.0.1:9/?token=x+y')
        expect(toScreenUpstreamUrl('6080-abc.e2b.app', null)).toBe(
            'wss://6080-abc.e2b.app/websockify'
        )
    })
})

// LB1-E: every word of the Computer bar is read from the real computer, or it is null
describe('toScreenMachine', () => {
    const startedAt = new Date('2026-12-17T10:00:00.000Z')
    const session = {
        id: 's1',
        vmId: 'sbx-1',
        sandboxStatus: 'RUNNING',
        sandboxStartedAt: startedAt,
    }
    const saved = {
        sandboxId: 'sbx-1',
        os: 'Ubuntu 24.04.1 LTS',
        osId: 'ubuntu',
        cpuCount: 2,
        memoryMb: 981,
        at: 1,
    }

    it('gives the saved facts of this sandbox and the last start or wake', () => {
        expect(toScreenMachine({ saved, session })).toEqual({
            os: 'Ubuntu 24.04.1 LTS',
            osId: 'ubuntu',
            cpuCount: 2,
            memoryMb: 981,
            startedAt: '2026-12-17T10:00:00.000Z',
        })
    })

    it('a computer that never reported is all null, never a guess', () => {
        expect(toScreenMachine({ saved: null, session })).toEqual({
            os: null,
            osId: null,
            cpuCount: null,
            memoryMb: null,
            startedAt: '2026-12-17T10:00:00.000Z',
        })
        expect(
            toScreenMachine({ saved: null, session: { ...session, sandboxStartedAt: null } })
                .startedAt
        ).toBeNull()
    })

    it("facts of another sandbox are not this computer's", () => {
        const other = toScreenMachine({ saved: { ...saved, sandboxId: 'older' }, session })
        expect(other.os).toBeNull()
        expect(other.cpuCount).toBeNull()
    })

    it('a part that was not read stays null next to the parts that were', () => {
        const part = toScreenMachine({ saved: { ...saved, os: null, memoryMb: null }, session })
        expect(part).toMatchObject({ os: null, osId: 'ubuntu', cpuCount: 2, memoryMb: null })
    })

    it('no start time while the computer does not run', () => {
        for (const sandboxStatus of ['PAUSED', 'STARTING', 'STOPPED', null]) {
            const machine = toScreenMachine({ saved, session: { ...session, sandboxStatus } })
            expect(machine.startedAt).toBeNull()
            // the facts of a paused computer are still true
            expect(machine.os).toBe('Ubuntu 24.04.1 LTS')
        }
        expect(toScreenMachine({ saved, session: { ...session, vmId: null } })).toEqual({
            os: null,
            osId: null,
            cpuCount: null,
            memoryMb: null,
            startedAt: null,
        })
    })
})
