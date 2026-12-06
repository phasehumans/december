import { beforeEach, describe, expect, it, mock } from 'bun:test'

import { SCREENCAST_SCRIPT_PATH } from '../../src/browser-runner-script'
import { E2BSandboxService } from '../../src/e2b-sandbox.service'
import { ScreenRelayService, readScreenLines } from '../../src/screen-relay.service'

// the live Computer tab (CV-B): frames only while someone looks
describe('screen relay', () => {
    let published: Array<{ channel: string; message: string }>
    let onStdout: ((chunk: string) => void) | null
    let endScript: () => void
    let handle: { kill: ReturnType<typeof mock>; wait: () => Promise<void> }
    let sandbox: any

    beforeEach(async () => {
        published = []
        onStdout = null
        E2BSandboxService.resetMockClient()
        ScreenRelayService.resetForTesting()
        ScreenRelayService.setMockRedisPublisher({
            publish: async (channel: string, message: string) => {
                published.push({ channel, message })
                return 1
            },
        })
        let finish: () => void = () => {}
        const ended = new Promise<void>((resolve) => {
            finish = resolve
        })
        endScript = finish
        handle = { kill: mock(async () => finish()), wait: () => ended }
        sandbox = {
            sandboxId: 'sb-screen',
            commands: {
                run: mock(async (command: string, options: any) => {
                    if (options?.background) {
                        onStdout = options.onStdout
                        return handle
                    }
                    return { exitCode: 0 }
                }),
            },
        }
        E2BSandboxService.setMockClient({ create: async () => sandbox })
        await E2BSandboxService.provisionSandbox({ sessionId: 'screen-1' })
    })

    const frames = () => published.filter((e) => e.channel === 'session_screen_frame:screen-1')
    const statuses = () =>
        published
            .filter((e) => e.channel === 'session_screen_status:screen-1')
            .map((e) => JSON.parse(e.message).status)

    it('starts the screencast for the first viewer and sends its frames', async () => {
        await ScreenRelayService.handleScreenAttach({ sessionId: 'screen-1', socketId: 'a' })
        expect(ScreenRelayService.isStreaming('screen-1')).toBe(true)
        const commands = sandbox.commands.run.mock.calls.map((call: any[]) => call[0])
        expect(commands.some((c: string) => c.includes(`> ${SCREENCAST_SCRIPT_PATH}`))).toBe(true)
        expect(commands[commands.length - 1]).toContain(`node ${SCREENCAST_SCRIPT_PATH}`)
        const runs = sandbox.commands.run.mock.calls.length

        // a frame in two chunks, then a second one
        const line = `DECEMBER_FRAME:${JSON.stringify({ data: 'abc', width: 1024, height: 640, at: 1 })}`
        onStdout!(line.slice(0, 20))
        onStdout!(`${line.slice(20)}\n${line}\n`)
        expect(frames()).toHaveLength(2)
        expect(JSON.parse(frames()[0]!.message).data).toBe('abc')
        expect(statuses()).toEqual(['live'])

        // a second viewer does not start a second script
        await ScreenRelayService.handleScreenAttach({ sessionId: 'screen-1', socketId: 'b' })
        expect(sandbox.commands.run.mock.calls).toHaveLength(runs)
    })

    it('stops when the last viewer leaves', async () => {
        await ScreenRelayService.handleScreenAttach({ sessionId: 'screen-1', socketId: 'a' })
        await ScreenRelayService.handleScreenAttach({ sessionId: 'screen-1', socketId: 'b' })
        await ScreenRelayService.handleScreenDetach({ sessionId: 'screen-1', socketId: 'a' })
        expect(handle.kill).not.toHaveBeenCalled()
        await ScreenRelayService.handleScreenDetach({ sessionId: 'screen-1', socketId: 'b' })
        expect(handle.kill).toHaveBeenCalled()
        expect(ScreenRelayService.isStreaming('screen-1')).toBe(false)
    })

    it('says idle when the sandbox has no browser yet, and when the script ends', async () => {
        await ScreenRelayService.handleScreenAttach({ sessionId: 'screen-1', socketId: 'a' })
        onStdout!('DECEMBER_SCREEN:idle\n')
        expect(statuses()).toEqual(['idle'])
        endScript()
        await new Promise((resolve) => setTimeout(resolve, 10))
        expect(ScreenRelayService.isStreaming('screen-1')).toBe(false)
    })

    it('says idle for a session with no running computer and runs nothing', async () => {
        await ScreenRelayService.handleScreenAttach({ sessionId: 'no-such-session', socketId: 'a' })
        expect(ScreenRelayService.isStreaming('no-such-session')).toBe(false)
        expect(
            published.some(
                (e) =>
                    e.channel === 'session_screen_status:no-such-session' &&
                    JSON.parse(e.message).status === 'idle'
            )
        ).toBe(true)
    })

    it('stops a stream nobody looks at any more', async () => {
        await ScreenRelayService.handleScreenAttach({ sessionId: 'screen-1', socketId: 'a' })
        await ScreenRelayService.handleScreenDetach({ sessionId: 'screen-1', socketId: 'a' })
        await ScreenRelayService.refreshStreams()
        expect(ScreenRelayService.isStreaming('screen-1')).toBe(false)
    })
})

describe('screen lines', () => {
    it('keeps the part of a line that has not ended', () => {
        const got: string[] = []
        let idle = 0
        const rest = readScreenLines({
            buffer: '',
            chunk: 'DECEMBER_FRAME:{"data":"a"}\nnoise\nDECEMBER_SCREEN:idle\nDECEMBER_FRA',
            onFrame: (json) => got.push(json),
            onIdle: () => {
                idle += 1
            },
        })
        expect(got).toEqual(['{"data":"a"}'])
        expect(idle).toBe(1)
        expect(rest).toBe('DECEMBER_FRA')
    })
})
