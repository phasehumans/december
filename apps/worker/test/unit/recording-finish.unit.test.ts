import { screenKeys } from '@december/shared'
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'

import {
    READ_SIZE_COMMAND,
    RECORDINGS_DIR,
    STOP_RECORDING_COMMAND,
    createComputerTool,
    stopAndKeepRecording,
} from '../../src/computer-tool'
import { E2BSandboxService } from '../../src/e2b-sandbox.service'
import { AUTO_RECORDING_TITLE, finishRecording } from '../../src/recording-finish'
import { SCREEN_COMMAND, ScreenService } from '../../src/screen.service'

import type { ArtifactStore, NewArtifactRow } from '../../src/artifacts'

const SESSION = 'sess-auto-recording'
const RECORDING_ID = '0f8a2c4e-1b2d-4c6e-8a0b-123456789abc'
const VIDEO = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70])
const STOPPED = (seconds = 42, size = VIDEO.byteLength) =>
    `DECEMBER_RECORDING:stopped ${RECORDING_ID} ${size} ${seconds}\n`

const fakeStore = (options: { fail?: boolean } = {}) => {
    const rows: NewArtifactRow[] = []
    const store: ArtifactStore = {
        countArtifacts: async () => 0,
        putBytes: async () => {
            if (options.fail) throw new Error('s3 is down')
        },
        deleteBytes: async () => undefined,
        createArtifact: async (row) => {
            rows.push(row)
            return {
                id: row.id,
                kind: 'recording',
                name: row.name,
                title: row.title,
                contentType: row.contentType,
                sizeBytes: row.sizeBytes,
                sourcePath: row.sourcePath,
                createdAt: '2026-12-13T14:05:02.000Z',
            }
        },
    }
    return { store, rows }
}

/** an E2B sandbox handle: commands.run answers the stop, files.read the video */
const fakeSandbox = (
    options: { stop?: string | (() => Promise<any>); read?: () => Promise<any> } = {}
) => {
    const commands: string[] = []
    const reads: Array<{ path: string; options: unknown }> = []
    const sandbox = {
        sandboxId: 'sb-auto-recording',
        commands: {
            run: mock(async (command: string) => {
                commands.push(command)
                if (command === STOP_RECORDING_COMMAND) {
                    if (typeof options.stop === 'function') return options.stop()
                    return { exitCode: 0, stdout: options.stop ?? STOPPED(), stderr: '' }
                }
                return { exitCode: 0, stdout: '', stderr: '' }
            }),
        },
        files: {
            read: mock(async (path: string, readOptions: unknown) => {
                reads.push({ path, options: readOptions })
                return options.read ? options.read() : VIDEO
            }),
        },
    }
    return { sandbox, commands, reads }
}

const finishWith = (
    sandbox: ReturnType<typeof fakeSandbox>['sandbox'] | null,
    store: ArtifactStore
) => {
    const events: Array<Record<string, unknown>> = []
    const done = finishRecording({
        sessionId: SESSION,
        sandbox,
        publish: async (event) => {
            events.push(event)
        },
        artifactStore: store,
        now: () => new Date('2026-12-13T14:05:02Z'),
    })
    return { done, events }
}

describe('stopAndKeepRecording (the save path of stop_recording)', () => {
    it('keeps the video as a RECORDING with its title, tells the web and removes the file', async () => {
        const { store, rows } = fakeStore()
        const commands: string[] = []
        const events: Array<Record<string, unknown>> = []
        const kept = await stopAndKeepRecording({
            sessionId: SESSION,
            exec: async (command) => {
                commands.push(command)
                return { exitCode: 0, output: command === STOP_RECORDING_COMMAND ? STOPPED() : '' }
            },
            readBytes: async () => VIDEO,
            publish: async (event) => {
                events.push(event)
            },
            artifactStore: store,
            now: () => new Date('2026-12-13T14:05:02Z'),
            title: '  Login test  ',
        })
        expect(kept.kind).toBe('saved')
        expect(rows[0]?.kind).toBe('RECORDING')
        expect(rows[0]?.title).toBe('Login test')
        expect(rows[0]?.name).toBe('recording-20261213-140502.mp4')
        expect(events[0]?.type).toBe('ArtifactShared')
        expect(commands[commands.length - 1]).toBe(`rm -f '${RECORDINGS_DIR}/${RECORDING_ID}.mp4'`)
    })

    it('keeps nothing over the cap', async () => {
        const { store, rows } = fakeStore()
        const kept = await stopAndKeepRecording({
            sessionId: SESSION,
            exec: async (command) => ({
                exitCode: 0,
                output: command === STOP_RECORDING_COMMAND ? STOPPED(42, 999 * 1024 * 1024) : '',
            }),
            readBytes: async () => VIDEO,
            publish: async () => undefined,
            artifactStore: store,
        })
        expect(kept.kind).toBe('over')
        expect(rows).toHaveLength(0)
    })
})

describe('finishRecording (run end and pause)', () => {
    it('stops and keeps a recording left running, titled "Recording"', async () => {
        const { store, rows } = fakeStore()
        const { sandbox, commands, reads } = fakeSandbox()
        const { done, events } = finishWith(sandbox, store)
        expect(await done).toBe(true)
        expect(commands[0]).toBe(STOP_RECORDING_COMMAND)
        expect(reads[0]).toEqual({
            path: `${RECORDINGS_DIR}/${RECORDING_ID}.mp4`,
            options: { format: 'bytes' },
        })
        expect(rows).toHaveLength(1)
        expect(rows[0]?.kind).toBe('RECORDING')
        expect(rows[0]?.title).toBe(AUTO_RECORDING_TITLE)
        expect(rows[0]?.contentType).toBe('video/mp4')
        expect(events).toHaveLength(1)
        expect(events[0]?.type).toBe('ArtifactShared')
        expect(commands).toContain(`rm -f '${RECORDINGS_DIR}/${RECORDING_ID}.mp4'`)
        // the stop waits up to 15 s for ffmpeg: the command gets more than that
        const stopCall = sandbox.commands.run.mock.calls[0] as unknown as [string, any]
        expect(stopCall[1].timeoutMs).toBeGreaterThan(15_000)
    })

    it('does nothing more when no recording runs', async () => {
        const { store, rows } = fakeStore()
        const { sandbox, commands } = fakeSandbox({ stop: 'DECEMBER_RECORDING:none\n' })
        const { done, events } = finishWith(sandbox, store)
        expect(await done).toBe(false)
        expect(commands).toEqual([STOP_RECORDING_COMMAND])
        expect(rows).toHaveLength(0)
        expect(events).toHaveLength(0)
    })

    it('does nothing without a sandbox that runs commands', async () => {
        const { store } = fakeStore()
        expect(await finishWith(null, store).done).toBe(false)
        expect(await finishWith({ sandboxId: 'x' } as any, store).done).toBe(false)
    })

    it('never throws: a command error, a read error or a store error is false', async () => {
        const failingRun = fakeSandbox({
            stop: async () => {
                throw new Error('sandbox is gone')
            },
        })
        expect(await finishWith(failingRun.sandbox, fakeStore().store).done).toBe(false)

        const failingRead = fakeSandbox({
            read: async () => {
                throw new Error('read failed')
            },
        })
        expect(await finishWith(failingRead.sandbox, fakeStore().store).done).toBe(false)
        // the file is removed all the same
        expect(failingRead.commands).toContain(`rm -f '${RECORDINGS_DIR}/${RECORDING_ID}.mp4'`)

        const failingStore = fakeStore({ fail: true })
        const okSandbox = fakeSandbox()
        const { done, events } = finishWith(okSandbox.sandbox, failingStore.store)
        expect(await done).toBe(false)
        expect(events).toHaveLength(0)
    })

    it('reads the output of an E2B exit error', async () => {
        const { store, rows } = fakeStore()
        const { sandbox } = fakeSandbox({
            stop: async () => {
                throw Object.assign(new Error('exit 1'), {
                    exitCode: 1,
                    stdout: STOPPED(),
                    stderr: '',
                })
            },
        })
        expect(await finishWith(sandbox, store).done).toBe(true)
        expect(rows).toHaveLength(1)
    })

    it('runs one stop at a time per session (run end and pause together)', async () => {
        const { store, rows } = fakeStore()
        let release: () => void = () => {}
        const gate = new Promise<void>((resolve) => {
            release = resolve
        })
        const { sandbox, commands } = fakeSandbox({
            stop: async () => {
                await gate
                return { exitCode: 0, stdout: STOPPED(), stderr: '' }
            },
        })
        const first = finishWith(sandbox, store)
        const second = finishWith(sandbox, store)
        release()
        expect(await first.done).toBe(true)
        expect(await second.done).toBe(true)
        expect(commands.filter((c) => c === STOP_RECORDING_COMMAND)).toHaveLength(1)
        expect(rows).toHaveLength(1)
    })
})

describe('computer tool onRecordingStart', () => {
    const toolWith = (marker: string) => {
        const onRecordingStart = mock(() => undefined)
        const tool = createComputerTool({
            sessionId: SESSION,
            exec: async (command) => ({
                exitCode: 0,
                output: command === READ_SIZE_COMMAND ? '' : marker,
            }),
            readBytes: async () => VIDEO,
            ensureScreen: async () => undefined,
            publish: async () => undefined,
            redis: null,
            sleep: async () => undefined,
            artifactStore: fakeStore().store,
            newRecordingId: () => RECORDING_ID,
            onRecordingStart,
        })
        return { tool, onRecordingStart }
    }

    it('is called when a recording starts or already runs, not when it cannot start', async () => {
        for (const [marker, calls] of [
            ['DECEMBER_RECORDING:started', 1],
            ['DECEMBER_RECORDING:busy', 1],
            ['DECEMBER_RECORDING:noffmpeg', 0],
            ['DECEMBER_RECORDING:failed no display', 0],
        ] as const) {
            const { tool, onRecordingStart } = toolWith(marker)
            await tool.execute({ action: 'start_recording' } as any, {} as any)
            expect(onRecordingStart).toHaveBeenCalledTimes(calls)
        }
    })
})

describe('pauseSandbox keeps a recording before the screen stops', () => {
    const PAUSE_SESSION = 'sess-pause-recording'

    const liveScreenRedis = () => {
        const values: Record<string, string> = {
            [screenKeys.state(PAUSE_SESSION)]: JSON.stringify({
                status: 'live',
                sandboxId: 'sb-pause-recording',
                at: Date.now(),
            }),
        }
        return {
            get: async (key: string) => values[key] ?? null,
            mget: async (...keys: string[]) => keys.map((key) => values[key] ?? null),
            set: async () => 'OK',
            del: async (...keys: string[]) => {
                for (const key of keys) delete values[key]
                return keys.length
            },
            expire: async () => 1,
            publish: async () => 1,
        }
    }

    beforeEach(() => {
        E2BSandboxService.resetMockClient()
        ScreenService.resetForTesting()
        ScreenService.setMockRedis(liveScreenRedis() as any)
    })

    afterEach(() => {
        ScreenService.resetForTesting()
        E2BSandboxService.resetMockClient()
    })

    const provision = async (stop: string | (() => Promise<any>)) => {
        const order: string[] = []
        const sandbox = {
            sandboxId: 'sb-pause-recording',
            commands: {
                run: mock(async (command: string) => {
                    if (command === STOP_RECORDING_COMMAND) {
                        order.push('recording')
                        if (typeof stop === 'function') return stop()
                        return { exitCode: 0, stdout: stop, stderr: '' }
                    }
                    if (command.startsWith(`${SCREEN_COMMAND} stop`)) order.push('screen')
                    return { exitCode: 0, stdout: '', stderr: '' }
                }),
            },
            files: { read: async () => VIDEO },
            pause: mock(async () => {
                order.push('pause')
            }),
        }
        E2BSandboxService.setMockClient({ create: async () => sandbox })
        await E2BSandboxService.provisionSandbox({
            sessionId: PAUSE_SESSION,
            backoffDelays: [1, 1, 1],
        })
        return { sandbox, order }
    }

    it('stops the recording first, then the screen, then pauses', async () => {
        // over the cap: kept out of S3 here, the order is what this test checks
        const { order } = await provision(STOPPED(42, 999 * 1024 * 1024))
        expect(await E2BSandboxService.pauseSandbox({ sessionId: PAUSE_SESSION })).toBe(true)
        expect(order).toEqual(['recording', 'screen', 'pause'])
    })

    it('still pauses when the recording cannot be stopped', async () => {
        const { order } = await provision(async () => {
            throw new Error('ffmpeg is stuck')
        })
        expect(await E2BSandboxService.pauseSandbox({ sessionId: PAUSE_SESSION })).toBe(true)
        expect(order).toEqual(['recording', 'screen', 'pause'])
    })
})
