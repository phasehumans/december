import { describe, expect, it } from 'bun:test'

import {
    createRfbInputFilter,
    parseScreenWsPath,
    rfbClientMessageLength,
    screenNoticeText,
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

const ready = () => {
    const filter = createRfbInputFilter()
    expect(filter.push(HANDSHAKE, false).forward).toEqual(HANDSHAKE)
    return filter
}

describe('RFB input filter', () => {
    it('passes the handshake and every message while the user holds the screen', () => {
        const filter = ready()
        const all = Buffer.concat([SET_ENCODINGS, UPDATE, KEY, POINTER, CUT, FENCE, QEMU_KEY])
        const result = filter.push(all, true)
        expect(result.forward).toEqual(all)
        expect(result.inputPassed).toBe(true)
        expect(result.dropped).toBe(0)
    })

    it('drops keys, pointer, clipboard and QEMU keys while the agent holds it', () => {
        const filter = ready()
        const result = filter.push(
            Buffer.concat([UPDATE, KEY, POINTER, CUT, CUT_EXTENDED, QEMU_KEY, FENCE]),
            false
        )
        expect(result.forward).toEqual(Buffer.concat([UPDATE, FENCE]))
        expect(result.dropped).toBe(5)
        expect(result.inputPassed).toBe(false)
    })

    it('never passes xvp (reboot, shut down)', () => {
        const filter = ready()
        expect(filter.push(XVP_REBOOT, true).forward).toBeNull()
    })

    it('reads a message split over frames, and the handshake byte by byte', () => {
        const filter = createRfbInputFilter()
        const out: Buffer[] = []
        for (const byte of HANDSHAKE) {
            const result = filter.push(Buffer.from([byte]), false)
            if (result.forward) out.push(result.forward)
        }
        expect(Buffer.concat(out)).toEqual(HANDSHAKE)

        expect(filter.push(KEY.subarray(0, 5), true).forward).toBeNull()
        expect(
            filter.push(Buffer.concat([KEY.subarray(5), UPDATE.subarray(0, 2)]), true).forward
        ).toEqual(KEY)
        expect(filter.push(UPDATE.subarray(2), false).forward).toEqual(UPDATE)
    })

    it('decides a split key on the mode when it is complete', () => {
        const filter = ready()
        expect(filter.push(KEY.subarray(0, 4), true).forward).toBeNull()
        const result = filter.push(KEY.subarray(4), false)
        expect(result.forward).toBeNull()
        expect(result.dropped).toBe(1)
    })

    it('closes on a stream it cannot read', () => {
        expect(createRfbInputFilter().push(Buffer.from('RFB 003.003\n'), true).error).toBeDefined()
        expect(
            createRfbInputFilter().push(Buffer.from('GET / HTTP/1.1\r\n'), true).error
        ).toBeDefined()

        const tight = createRfbInputFilter()
        expect(
            tight.push(Buffer.concat([HANDSHAKE.subarray(0, 12), Buffer.from([16])]), true).error
        ).toBe('unsupported security type 16')

        const unknown = ready()
        expect(unknown.push(Buffer.from([77, 0, 0]), true).error).toBe('unknown RFB message 77')
        // after an error nothing passes
        expect(unknown.push(UPDATE, true).forward).toBeNull()

        const huge = ready()
        expect(huge.push(Buffer.from([6, 0, 0, 0, 0x7f, 0, 0, 0]), true).error).toBe(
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

    it('words the give back row', () => {
        expect(screenNoticeText(2)).toBe('You used the computer · 2 min')
    })
})
