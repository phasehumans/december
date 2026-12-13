/**
 * A screen recording the agent never stopped (DV3-B) is kept when its run ends (finished,
 * failed or stopped by the user) and before its sandbox pauses: the same stop and save as
 * the agent's stop_recording, with the title "Recording". It never throws: a run or a pause
 * never fails because of a recording.
 */
import { stopAndKeepRecording } from './computer-tool'

import type { ArtifactStore } from './artifacts'

export const AUTO_RECORDING_TITLE = 'Recording'

/** the stop waits up to 15 s for ffmpeg to finish the file */
const STOP_TIMEOUT_MS = 30_000

type RunCommand = (command: string, options?: Record<string, unknown>) => Promise<any>

/** the part of an E2B sandbox handle the stop needs */
export interface RecordingSandbox {
    commands?: { run?: RunCommand }
    files?: { read?: (path: string, options?: Record<string, unknown>) => Promise<any> }
}

export type FinishRecordingInput = {
    sessionId: string
    sandbox?: RecordingSandbox | null
    /** tells the web: the ArtifactShared event */
    publish: (event: Record<string, unknown>) => Promise<void>
    artifactStore?: ArtifactStore
    now?: () => Date
}

/** one stop at a time per session: a pause waits for the stop of the run that just ended */
const inflight = new Map<string, Promise<boolean>>()

const runCommand = async (run: RunCommand, command: string) => {
    try {
        const result = await run(command, { timeoutMs: STOP_TIMEOUT_MS })
        return {
            exitCode: typeof result?.exitCode === 'number' ? result.exitCode : 0,
            output: `${result?.stdout ?? ''}${result?.stderr ?? ''}`,
        }
    } catch (error: any) {
        // E2B throws on a non-zero exit; its output is still there
        if (typeof error?.exitCode === 'number') {
            return {
                exitCode: error.exitCode,
                output: `${error?.stdout ?? ''}${error?.stderr ?? ''}`,
            }
        }
        throw error
    }
}

const finish = async (data: FinishRecordingInput): Promise<boolean> => {
    const { sessionId, sandbox, publish, artifactStore, now } = data
    const run = sandbox?.commands?.run
    if (!sandbox || typeof run !== 'function') return false
    try {
        const kept = await stopAndKeepRecording({
            sessionId,
            exec: (command) => runCommand(run.bind(sandbox.commands), command),
            readBytes: async (path) => {
                if (typeof sandbox.files?.read !== 'function') {
                    throw new Error('the sandbox is not connected')
                }
                return sandbox.files.read(path, { format: 'bytes' })
            },
            publish,
            ...(artifactStore ? { artifactStore } : {}),
            ...(now ? { now } : {}),
            title: AUTO_RECORDING_TITLE,
        })
        if (kept.kind === 'saved') {
            console.log(
                `[Recording] kept a recording the agent left running in session ${sessionId} (${kept.seconds} s)`
            )
            return true
        }
        if (kept.kind !== 'none') {
            console.warn(
                `[Recording] a recording left running in session ${sessionId} was not kept: ${kept.kind}`
            )
        }
        return false
    } catch (error) {
        console.warn(
            `[Recording] could not stop a recording of session ${sessionId}:`,
            (error as Error)?.message || error
        )
        return false
    }
}

/** stops and keeps the recording that runs in the sandbox, if any; true when one was kept */
export const finishRecording = (data: FinishRecordingInput): Promise<boolean> => {
    const { sessionId } = data
    const running = inflight.get(sessionId)
    if (running) return running
    const done = finish(data).finally(() => {
        inflight.delete(sessionId)
    })
    inflight.set(sessionId, done)
    return done
}
