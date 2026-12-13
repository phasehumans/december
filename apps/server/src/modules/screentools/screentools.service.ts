import { randomUUID } from 'node:crypto'

import {
    ARTIFACT_MAX_SCREENSHOTS,
    SCREEN_SIGNAL_CHANNEL,
    SCREEN_VNC_PASS_PATH,
    safeAttachmentName,
    toSessionArtifactView,
} from '@december/shared'
import { publishEvent } from '@december/shared/queue'

import { AppError } from '../../shared/appError'
import { deleteObject, getBinaryFile, putBinaryFile } from '../../shared/project-storage'
import { artifactPrefix } from '../artifact/artifact.utils'
import { executeSandboxCommand, writeSandboxBytes } from '../platform/platform.utils'
import { screenService } from '../screen/screen.service'

import { screenToolsRepository } from './screentools.repository'
import {
    CLIPBOARD_SCRIPT,
    OPEN_FILE_SCRIPT,
    OPEN_PORT_SCRIPT,
    RESTART_CHROMIUM_SCRIPT,
    RESTART_SCREEN_SCRIPT,
    SCREEN_SIZE_SCRIPT,
    SCREENSHOT_SCRIPT,
    artifactOpenPath,
    isHtmlArtifact,
    parseClipboardOutput,
    parseOpenOutput,
    parseRestartOutput,
    parseScreenshotOutput,
    parseSizeOutput,
    restartNotice,
    screenshotFileName,
    toFileUrl,
} from './screentools.utils'

import type {
    ClipboardResult,
    OpenArtifact,
    OpenArtifactResult,
    OpenPort,
    OpenPortResult,
    RestartResult,
    RestartScreenPart,
    ScreenSizeResult,
    ScreenToolsSessionRef,
    ScreenshotResult,
    SetScreenSize,
} from './screentools.types'

const SHORT_TIMEOUT_MS = 20_000
const START_TIMEOUT_MS = 90_000
const OPEN_TIMEOUT_MS = 40_000

const run = async (data: {
    sandboxId: string
    sessionId: string
    command: string
    envs?: Record<string, string>
    timeoutMs: number
    failure: string
}): Promise<string> => {
    const { sandboxId, sessionId, command, envs, timeoutMs, failure } = data
    try {
        const { stdout } = await executeSandboxCommand({
            sandboxId,
            sessionId,
            command,
            cwd: '/',
            ...(envs ? { envs } : {}),
            timeoutMs,
        })
        return stdout
    } catch (error) {
        console.warn(`[ScreenTools] ${failure} (${sessionId}):`, error)
        throw new AppError(`${failure}. Try again.`, 502)
    }
}

/** the screen's sockets close, so open tabs connect again to the new screen */
const closeScreenSockets = async (sessionId: string) => {
    await publishEvent(SCREEN_SIGNAL_CHANNEL, { sessionId, closed: true }).catch(
        (error: unknown) => {
            console.warn('[ScreenTools] could not close the screen sockets:', error)
        }
    )
}

/** the chat row of a restart; it never fails the restart */
const saveRestartNotice = async (data: RestartScreenPart) => {
    const { sessionId, target } = data
    const { text, content } = restartNotice(target)
    try {
        // appendScreenNotice tells the open tabs (ChatNotice) itself (Q13)
        return await screenService.appendScreenNotice({
            sessionId,
            content,
            block: { type: 'notice', kind: 'screen_restart', text },
        })
    } catch (error) {
        console.warn(`[ScreenTools] could not save the restart row of ${sessionId}:`, error)
        return null
    }
}

/**
 * ⋯ > Restart Chromium and Restart screen (DT11-A). Chromium: the kept browser and its
 * daemon stop; on a live screen it opens again, else the agent's next browser step starts
 * it. Screen: `december-screen stop` and `start` with the same password, so open tabs
 * connect again. Each adds a chat row, and the agent's next step looks first.
 */
const restart = async (data: RestartScreenPart): Promise<RestartResult> => {
    const { userId, sessionId, target } = data

    if (target === 'chromium') {
        const session = await screenService.requireScreenSession({ userId, sessionId })
        const output = await run({
            sandboxId: session.vmId,
            sessionId,
            command: RESTART_CHROMIUM_SCRIPT,
            timeoutMs: SHORT_TIMEOUT_MS,
            failure: 'Could not restart Chromium',
        })
        if (parseRestartOutput(output) !== 'ok') {
            throw new AppError('Could not restart Chromium. Try again.', 502)
        }
    } else {
        await restartScreen({ userId, sessionId })
    }

    await screenToolsRepository.markUserUsed(sessionId)
    const notice = await saveRestartNotice({ userId, sessionId, target })
    return { ok: true, notice, ...(target === 'screen' ? { status: 'live' as const } : {}) }
}

/**
 * Restart screen: `december-screen stop` and `start` with the same password. It holds the
 * screen's start lock and writes the state starting, so nothing else starts the screen or
 * hands out a ticket to it meanwhile (Q3). Live is written and told only when the screen
 * and its real size are back (Q2).
 */
const restartScreen = async (data: ScreenToolsSessionRef): Promise<void> => {
    const { userId, sessionId } = data
    const { session, state } = await screenService.requireLiveScreen({ userId, sessionId })
    const lock = { sessionId, owner: `server:${randomUUID()}` }
    if (!(await screenToolsRepository.takeStartLock(lock))) {
        throw new AppError('The screen is starting. Try again in a moment.', 409)
    }
    try {
        const { step: _step, ...kept } = state
        await screenToolsRepository.writeScreenState(sessionId, {
            ...kept,
            status: 'starting',
            at: Date.now(),
        })
        const tz = await screenToolsRepository.readTimeZone(sessionId)
        await screenService.publishScreenEvent({
            sessionId,
            event: { type: 'ScreenStatus', status: 'starting' },
        })
        await closeScreenSockets(sessionId)
        // the screen comes back at the size it had (december-screen start reads the env)
        const size = await screenService.readScreenSize({ sessionId })
        // a script that could not run is a screen that did not come back
        const outcome = await run({
            sandboxId: session.vmId,
            sessionId,
            command: RESTART_SCREEN_SCRIPT,
            envs: {
                PASS_FILE: SCREEN_VNC_PASS_PATH,
                SCREEN_TZ: tz ?? '',
                DECEMBER_SCREEN_SIZE: `${size.width}x${size.height}`,
                DECEMBER_SCREEN_SIZE_SOURCE: size.source,
            },
            timeoutMs: START_TIMEOUT_MS,
            failure: 'Could not restart the screen',
        }).then(parseRestartOutput, () => 'failed' as const)
        if (outcome !== 'ok') {
            await screenToolsRepository.forgetScreenState(sessionId)
            await screenService.publishScreenEvent({
                sessionId,
                event: { type: 'ScreenStatus', status: 'off' },
            })
            throw new AppError(
                outcome === 'off'
                    ? 'The screen is not on. Start it first.'
                    : 'Could not restart the screen. Start it again.',
                outcome === 'off' ? 409 : 502
            )
        }
        await screenToolsRepository.writeScreenState(sessionId, {
            ...kept,
            status: 'live',
            step: 'ready',
            at: Date.now(),
        })
        // an older template starts at 1024x768 whatever was asked: the real size counts
        await screenService.syncScreenSize({ sessionId })
        await screenService.publishScreenEvent({
            sessionId,
            event: { type: 'ScreenStatus', status: 'live', step: 'ready' },
        })
    } finally {
        await screenToolsRepository.releaseStartLock(lock)
    }
}

/** ⋯ > Copy from computer (DT8-A): the text on the computer's clipboard, at most 100 KB */
const readClipboard = async (data: ScreenToolsSessionRef): Promise<ClipboardResult> => {
    const { userId, sessionId } = data
    const { session } = await screenService.requireLiveScreen({ userId, sessionId })
    const output = await run({
        sandboxId: session.vmId,
        sessionId,
        command: CLIPBOARD_SCRIPT,
        timeoutMs: SHORT_TIMEOUT_MS,
        failure: 'Could not read the clipboard of the computer',
    })
    const text = parseClipboardOutput(output)
    if (text === null) {
        throw new AppError('This computer cannot share its clipboard.', 409)
    }
    return { text }
}

/**
 * The screen's size (SZ1-C, DT12-A): the Computer tab's shape (`tab`) or one the user
 * picked in ⋯ > Screen size (`user`). Q1: a picked size stays; a tab size then changes
 * nothing (`applied: false`, the size it has) until Fit the tab (`fit`).
 */
const setSize = async (data: SetScreenSize): Promise<ScreenSizeResult> => {
    const { userId, sessionId, width, height, source, fit } = data
    const { session } = await screenService.requireLiveScreen({ userId, sessionId })
    const saved = await screenService.readScreenSize({ sessionId })
    if (source === 'tab' && !fit && saved.source === 'user') {
        return { ...saved, applied: false }
    }
    const outcome = parseSizeOutput(
        await run({
            sandboxId: session.vmId,
            sessionId,
            command: SCREEN_SIZE_SCRIPT,
            envs: { SIZE: `${width}x${height}`, SOURCE: source },
            timeoutMs: SHORT_TIMEOUT_MS,
            failure: 'Could not change the screen size',
        })
    )
    if (outcome === 'none') {
        throw new AppError('This screen size is not available on this computer.', 409)
    }
    if (outcome === 'failed') {
        throw new AppError('Could not change the screen size. Try again.', 502)
    }
    const size = await screenService.saveScreenSize({ sessionId, width, height, source })
    return { ...size, applied: true }
}

/**
 * ⋯ > Open :3000 in the desktop (CT6-C): the app opens in the screen's Chromium (the
 * agent's own browser), in a new tab. Only a port the worker found for this session's app.
 */
const openPort = async (data: OpenPort): Promise<OpenPortResult> => {
    const { userId, sessionId, port } = data
    const { session } = await screenService.requireLiveScreen({ userId, sessionId })
    const ports = await screenToolsRepository.readAppPorts(sessionId)
    if (!ports.includes(port)) {
        throw new AppError(`No app runs on :${port} in this session.`, 409)
    }
    const outcome = parseOpenOutput(
        await run({
            sandboxId: session.vmId,
            sessionId,
            command: OPEN_PORT_SCRIPT,
            envs: { PORT: String(port) },
            timeoutMs: OPEN_TIMEOUT_MS,
            failure: `Could not open :${port}`,
        })
    )
    if (outcome === 'none') {
        throw new AppError('This computer cannot open apps on its screen.', 409)
    }
    if (outcome === 'failed') throw new AppError(`Could not open :${port}. Try again.`, 502)
    // a new tab in the agent's browser: its next step looks first
    await screenToolsRepository.markUserUsed(sessionId)
    return { ok: true }
}

/**
 * Open on the computer (ONE1-B): an HTML artifact of the session is written into the
 * sandbox and opened in a new tab of the screen's Chromium, so its scripts and links run
 * on the computer and not on December's page. Only on a live screen.
 */
const openArtifact = async (data: OpenArtifact): Promise<OpenArtifactResult> => {
    const { userId, sessionId, artifactId } = data
    await screenService.requireOwnedSession({ userId, sessionId })
    const artifact = await screenToolsRepository.findOwnedArtifact({
        sessionId,
        userId,
        artifactId,
    })
    if (!artifact) throw new AppError('Artifact not found', 404)
    if (!isHtmlArtifact(artifact)) {
        throw new AppError('Only HTML files open on the computer.', 400)
    }
    const { session } = await screenService.requireLiveScreen({ userId, sessionId })

    const file = await getBinaryFile(artifact.fileKey)
    if (!file) throw new AppError('Artifact not found', 404)
    const path = artifactOpenPath({ artifactId, safeName: safeAttachmentName(artifact.name) })
    try {
        await writeSandboxBytes({ sandboxId: session.vmId, path, content: file.body })
    } catch (error) {
        console.warn(`[ScreenTools] could not write ${artifactId} into ${sessionId}:`, error)
        throw new AppError('Could not open the file. Try again.', 502)
    }
    const outcome = parseOpenOutput(
        await run({
            sandboxId: session.vmId,
            sessionId,
            command: OPEN_FILE_SCRIPT,
            envs: { URL: toFileUrl(path) },
            timeoutMs: OPEN_TIMEOUT_MS,
            failure: 'Could not open the file',
        })
    )
    if (outcome === 'none') {
        throw new AppError('This computer cannot open apps on its screen.', 409)
    }
    if (outcome === 'failed') throw new AppError('Could not open the file. Try again.', 502)
    // a new tab in the agent's browser: its next step looks first
    await screenToolsRepository.markUserUsed(sessionId)
    return { ok: true, path }
}

/**
 * ⋯ > Screenshot to Artifacts (DT12-A): the screen as it is now, kept as a SCREENSHOT
 * artifact like the ones the agent takes, within the same cap.
 */
const saveScreenshot = async (data: ScreenToolsSessionRef): Promise<ScreenshotResult> => {
    const { userId, sessionId } = data
    const { session } = await screenService.requireLiveScreen({ userId, sessionId })

    if ((await screenToolsRepository.countScreenshots(sessionId)) >= ARTIFACT_MAX_SCREENSHOTS) {
        throw new AppError(
            `This session has ${ARTIFACT_MAX_SCREENSHOTS} screenshots. Delete one to add another.`,
            409
        )
    }

    const bytes = parseScreenshotOutput(
        await run({
            sandboxId: session.vmId,
            sessionId,
            command: SCREENSHOT_SCRIPT,
            timeoutMs: SHORT_TIMEOUT_MS,
            failure: 'Could not take a screenshot',
        })
    )
    if (!bytes) throw new AppError('Could not take a screenshot. Try again.', 502)

    const id = randomUUID()
    const name = screenshotFileName(new Date())
    const fileKey = `${artifactPrefix(sessionId)}${id}/${name}`
    const contentType = 'image/jpeg'
    await putBinaryFile({ key: fileKey, content: bytes, contentType })

    let artifact
    try {
        artifact = toSessionArtifactView(
            await screenToolsRepository.createScreenshotArtifact({
                id,
                sessionId,
                name,
                contentType,
                sizeBytes: bytes.byteLength,
                fileKey,
            })
        )
    } catch (error) {
        await deleteObject(fileKey).catch((cleanupError: unknown) => {
            console.warn('[ScreenTools] could not remove a screenshot with no row:', cleanupError)
        })
        throw error
    }

    await screenService.publishScreenEvent({
        sessionId,
        event: { type: 'ArtifactShared', sessionId, artifact },
    })
    return { artifact }
}

export const screenToolsService = {
    restart,
    readClipboard,
    setSize,
    openPort,
    openArtifact,
    saveScreenshot,
}
