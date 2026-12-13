import { screenKeys } from '@december/shared'
import { describe, expect, it, mock } from 'bun:test'

import {
    READ_SIZE_COMMAND,
    RECORDINGS_DIR,
    STOP_RECORDING_COMMAND,
    agentShownKey,
    createComputerTool,
    parseStartRecording,
    parseStopRecording,
    recordingBitRate,
    recordingName,
    startRecordingCommand,
} from '../../src/computer-tool'
import { readScreenNow } from '../../src/screen-sleep'

import type { ArtifactStore, NewArtifactRow } from '../../src/artifacts'

const SESSION = 'sess-recording-1'
const RECORDING_ID = '0f8a2c4e-1b2d-4c6e-8a0b-123456789abc'
const VIDEO = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70])

const fakeRedis = (initial: Record<string, string> = {}) => {
    const values: Record<string, string> = { ...initial }
    return {
        values,
        get: mock(async (key: string) => values[key] ?? null),
        getdel: mock(async (key: string) => {
            const value = values[key] ?? null
            delete values[key]
            return value
        }),
        set: mock(async (key: string, value: string) => {
            values[key] = value
            return 'OK'
        }),
        del: mock(async () => 1),
        rpush: mock(async () => 1),
        expire: mock(async () => 1),
        lpop: mock(async () => null),
        publish: mock(async () => 1),
    }
}

const fakeStore = (count = 0) => {
    const rows: NewArtifactRow[] = []
    const puts: Array<{ key: string; contentType: string; size: number }> = []
    const store: ArtifactStore = {
        countArtifacts: async () => count,
        putBytes: async ({ key, bytes, contentType }) => {
            puts.push({ key, contentType, size: bytes.byteLength })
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
    return { store, rows, puts }
}

const setup = (
    options: {
        redis?: ReturnType<typeof fakeRedis>
        answer?: (command: string) => string
        count?: number
        bytes?: Uint8Array
        sandboxId?: string
        size?: string
    } = {}
) => {
    const redis = options.redis ?? fakeRedis()
    const commands: string[] = []
    const events: Array<Record<string, unknown>> = []
    const reads: string[] = []
    const ensureScreen = mock(async () => undefined)
    const { store, rows, puts } = fakeStore(options.count)
    const tool = createComputerTool({
        sessionId: SESSION,
        exec: async (command) => {
            if (command === READ_SIZE_COMMAND) {
                return { exitCode: 0, output: options.size ?? '' }
            }
            commands.push(command)
            return { exitCode: 0, output: options.answer?.(command) ?? '' }
        },
        readBytes: async (path) => {
            reads.push(path)
            return options.bytes ?? VIDEO
        },
        ensureScreen,
        publish: async (event) => {
            events.push(event)
        },
        redis,
        sleep: async () => undefined,
        sandboxId: () => options.sandboxId ?? 'sbx-now',
        artifactStore: store,
        newRecordingId: () => RECORDING_ID,
        now: () => new Date('2026-12-13T14:05:02Z'),
    })
    const run = (input: Record<string, unknown>) =>
        tool.execute(input as any, { toolCallId: 'call-1' } as any) as any
    return { run, redis, commands, events, reads, ensureScreen, rows, puts }
}

const liveState = (sandboxId: string) =>
    JSON.stringify({ status: 'live', sandboxId, at: Date.now() })

describe('recording scripts', () => {
    it('keeps 10 minutes inside 90% of the artifact cap', () => {
        const bits = recordingBitRate(20 * 1024 * 1024)
        expect(bits).toBe(251658)
        expect((bits * 600) / 8).toBeLessThan(20 * 1024 * 1024)
        expect(recordingBitRate(1)).toBe(64_000)
        expect(recordingBitRate(10_000 * 1024 * 1024)).toBe(2_000_000)
    })

    it('starts ffmpeg x11grab of :0 at 10 fps, at most 600 s, into the recordings folder', () => {
        const command = startRecordingCommand(RECORDING_ID)
        expect(command).toContain('-f x11grab -framerate 10 -draw_mouse 1 -i :0')
        expect(command).toContain('-t 600')
        expect(command).toContain('-c:v libx264')
        expect(command).toContain('-pix_fmt yuv420p -movflags +faststart')
        expect(command).toContain(`"$DIR/${RECORDING_ID}.mp4"`)
        expect(command).toContain(`DIR=${RECORDINGS_DIR}`)
        expect(command).toContain('DISPLAY=:0 setsid nohup ffmpeg')
    })

    it('refuses an id that is not ours', () => {
        expect(() => startRecordingCommand('x; rm -rf /')).toThrow()
    })

    it('stops with SIGTERM so ffmpeg finishes the file', () => {
        expect(STOP_RECORDING_COMMAND).toContain('kill -TERM "$PID"')
        expect(STOP_RECORDING_COMMAND).toContain('stat -c %s')
    })

    it('reads the marker lines', () => {
        expect(parseStartRecording('DECEMBER_RECORDING:started\n')).toEqual({ kind: 'started' })
        expect(parseStartRecording('DECEMBER_RECORDING:busy')).toEqual({ kind: 'busy' })
        expect(parseStartRecording('DECEMBER_RECORDING:noffmpeg')).toEqual({ kind: 'noffmpeg' })
        expect(parseStartRecording('DECEMBER_RECORDING:failed Cannot open display')).toEqual({
            kind: 'failed',
            reason: 'Cannot open display',
        })
        expect(parseStopRecording(`DECEMBER_RECORDING:stopped ${RECORDING_ID} 2048 42`)).toEqual({
            kind: 'stopped',
            id: RECORDING_ID,
            sizeBytes: 2048,
            seconds: 42,
        })
        expect(parseStopRecording('DECEMBER_RECORDING:none')).toEqual({ kind: 'none' })
        expect(parseStopRecording('DECEMBER_RECORDING:empty')).toEqual({ kind: 'empty' })
        expect(parseStopRecording('garbage')).toEqual({ kind: 'failed' })
    })

    it('names a recording by the UTC time', () => {
        expect(recordingName(new Date('2026-12-13T14:05:02Z'))).toBe(
            'recording-20261213-140502.mp4'
        )
    })
})

describe('computer tool start_recording / stop_recording', () => {
    it('starts the screen when it is off, then starts the recording', async () => {
        const { run, commands, ensureScreen } = setup({
            answer: () => 'DECEMBER_RECORDING:started',
        })
        const result = await run({ action: 'start_recording' })
        expect(ensureScreen).toHaveBeenCalledTimes(1)
        expect(commands[0]).toContain('x11grab')
        expect(result).toContain('Recording the screen (at most 10 minutes)')
    })

    it('runs while the user holds the screen and leaves the "user used it" mark', async () => {
        const redis = fakeRedis({
            [screenKeys.state(SESSION)]: liveState('sbx-now'),
            [screenKeys.control(SESSION)]: 'user',
            [screenKeys.userUsed(SESSION)]: '1',
        })
        const { run, ensureScreen } = setup({
            redis,
            answer: () => 'DECEMBER_RECORDING:started',
        })
        const result = await run({ action: 'start_recording' })
        expect(result).toContain('Recording the screen')
        expect(ensureScreen).not.toHaveBeenCalled()
        expect(redis.values[screenKeys.userUsed(SESSION)]).toBe('1')
    })

    it('says so when a recording runs, ffmpeg is missing, or the cap is reached', async () => {
        expect(
            await setup({ answer: () => 'DECEMBER_RECORDING:busy' }).run({
                action: 'start_recording',
            })
        ).toBe('A recording is already running. Call stop_recording first.')
        expect(
            await setup({ answer: () => 'DECEMBER_RECORDING:noffmpeg' }).run({
                action: 'start_recording',
            })
        ).toContain('cannot record the screen')
        const capped = setup({ count: 10 })
        expect(await capped.run({ action: 'start_recording' })).toContain(
            'already has 10 recordings'
        )
        expect(capped.commands).toHaveLength(0)
    })

    it('keeps a stopped recording as a RECORDING artifact and tells the web', async () => {
        const { run, commands, events, reads, rows, puts } = setup({
            answer: (command) =>
                command === STOP_RECORDING_COMMAND
                    ? `DECEMBER_RECORDING:stopped ${RECORDING_ID} ${VIDEO.byteLength} 75`
                    : '',
        })
        const result = await run({ action: 'stop_recording', title: '  Sign-up flow  ' })
        expect(result).toBe(
            'Saved the recording (1 min 15 s). The user sees it in the Artifacts tab.'
        )
        expect(reads).toEqual([`${RECORDINGS_DIR}/${RECORDING_ID}.mp4`])
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
            sessionId: SESSION,
            kind: 'RECORDING',
            name: 'recording-20261213-140502.mp4',
            title: 'Sign-up flow',
            contentType: 'video/mp4',
            sizeBytes: VIDEO.byteLength,
            sourcePath: null,
        })
        expect(puts[0]?.key).toMatch(
            new RegExp(`^sessions/${SESSION}/artifacts/.+/recording-20261213-140502\\.mp4$`)
        )
        expect(puts[0]?.contentType).toBe('video/mp4')
        expect(events).toEqual([
            expect.objectContaining({
                type: 'ArtifactShared',
                sessionId: SESSION,
                artifact: expect.objectContaining({ kind: 'recording' }),
            }),
        ])
        // the file in the sandbox goes once it is kept
        expect(commands.at(-1)).toBe(`rm -f '${RECORDINGS_DIR}/${RECORDING_ID}.mp4'`)
    })

    it('says when it stopped at the 10 minute limit', async () => {
        const { run } = setup({
            answer: (command) =>
                command === STOP_RECORDING_COMMAND
                    ? `DECEMBER_RECORDING:stopped ${RECORDING_ID} ${VIDEO.byteLength} 600`
                    : '',
        })
        expect(await run({ action: 'stop_recording' })).toContain(
            'It stopped at the 10 minute limit.'
        )
    })

    it('does not keep a recording over the cap, and removes it', async () => {
        const { run, rows, commands } = setup({
            answer: (command) =>
                command === STOP_RECORDING_COMMAND
                    ? `DECEMBER_RECORDING:stopped ${RECORDING_ID} ${200 * 1024 * 1024} 300`
                    : '',
        })
        expect(await run({ action: 'stop_recording' })).toContain('was not kept')
        expect(rows).toHaveLength(0)
        expect(commands.at(-1)).toContain('rm -f')
    })

    it('says when no recording runs', async () => {
        const { run, rows } = setup({ answer: () => 'DECEMBER_RECORDING:none' })
        expect(await run({ action: 'stop_recording' })).toBe('Error: no recording is running.')
        expect(rows).toHaveLength(0)
    })
})

describe('Q6: a live screen of another sandbox is not this one', () => {
    it('readScreenNow counts a live state only for the same sandbox when one is given', async () => {
        const redis = fakeRedis({ [screenKeys.state(SESSION)]: liveState('sbx-old') })
        expect((await readScreenNow({ redis, sessionId: SESSION })).live).toBe(true)
        expect(
            (await readScreenNow({ redis, sessionId: SESSION, sandboxId: 'sbx-old' })).live
        ).toBe(true)
        expect(
            (await readScreenNow({ redis, sessionId: SESSION, sandboxId: 'sbx-new' })).live
        ).toBe(false)
    })

    it('the tool starts the screen when the live state is of an older sandbox', async () => {
        const redis = fakeRedis({ [screenKeys.state(SESSION)]: liveState('sbx-old') })
        const { run, ensureScreen } = setup({ redis, sandboxId: 'sbx-new' })
        await run({ action: 'screenshot' })
        expect(ensureScreen).toHaveBeenCalledTimes(1)
    })

    it('the tool does not start a live screen of its own sandbox', async () => {
        const redis = fakeRedis({ [screenKeys.state(SESSION)]: liveState('sbx-now') })
        const { run, ensureScreen } = setup({ redis, sandboxId: 'sbx-now' })
        await run({ action: 'screenshot' })
        expect(ensureScreen).not.toHaveBeenCalled()
    })
})

describe('Q7: the first pointed action of a run is checked against the last screenshot', () => {
    it('keeps the size of each screenshot in Redis', async () => {
        const { run, redis } = setup()
        await run({ action: 'screenshot' })
        expect(JSON.parse(redis.values[agentShownKey(SESSION)] as string)).toEqual({
            width: 1024,
            height: 768,
        })
    })

    it('a click of a new run on a screen that changed size does nothing and returns a screenshot', async () => {
        const redis = fakeRedis({
            [agentShownKey(SESSION)]: JSON.stringify({ width: 1024, height: 768 }),
        })
        const { run, commands } = setup({ redis, size: '1280 800\n' })
        const result = await run({ action: 'left_click', x: 500, y: 400 })
        expect(result.text).toContain('The screen changed size since your last screenshot')
        expect(result.text).toContain('1280x800')
        expect(commands.some((command) => command.includes('click 1'))).toBe(false)
    })

    it('a click of a new run on the same size runs', async () => {
        const redis = fakeRedis({
            [agentShownKey(SESSION)]: JSON.stringify({ width: 1024, height: 768 }),
        })
        const { run, commands } = setup({ redis, size: '1024 768\n' })
        const result = await run({ action: 'left_click', x: 500, y: 400 })
        expect(result.text).toBe('Clicked at 500, 400.')
        expect(commands[0]).toContain('click 1')
    })
})

describe('Q1: ComputerStep names its session', () => {
    it('puts sessionId on the event', async () => {
        const { run, events } = setup()
        await run({ action: 'screenshot' })
        const step = events.find((event) => event.type === 'ComputerStep')
        expect(step?.sessionId).toBe(SESSION)
    })
})
