import { AppError } from '../../shared/appError'
import { executeSandboxCommand, streamSandboxFile } from '../platform/platform.utils'

import { screenFilesRepository } from './screenfiles.repository'
import {
    CHECK_DOWNLOAD_SCRIPT,
    DOWNLOAD_MAX_BYTES,
    DOWNLOAD_MAX_MB,
    DOWNLOADS_DIR,
    LIST_DOWNLOADS_SCRIPT,
    parseCheckedSize,
    parseDownloadsOutput,
} from './screenfiles.utils'

import type {
    DownloadFile,
    OpenDownload,
    OpenedDownload,
    ScreenMachine,
    ScreenSessionRef,
} from './screenfiles.types'

const SCRIPT_TIMEOUT_MS = 20_000

/**
 * The running machine of a session of this user. Reaching a paused machine would wake
 * it, so a paused one is refused like the other screen routes do.
 */
const loadRunningMachine = async (data: ScreenSessionRef): Promise<ScreenMachine> => {
    const { userId, sessionId } = data
    const session = await screenFilesRepository.findOwnedSession(sessionId, userId)
    if (!session) throw new AppError('Session not found', 404)
    if (session.sandboxStatus === 'PAUSED' && session.vmId) {
        throw new AppError('The computer is paused. Resume it to see this.', 409)
    }
    if (!session.vmId || session.sandboxStatus !== 'RUNNING') {
        throw new AppError('This session has no machine. Send a message to start one.', 409)
    }
    return { id: session.id, vmId: session.vmId }
}

/** the files Chromium saved in ~/Downloads, newest first (RC6-A) */
const listDownloads = async (data: ScreenSessionRef): Promise<DownloadFile[]> => {
    const { userId, sessionId } = data
    const machine = await loadRunningMachine({ userId, sessionId })
    let stdout: string
    try {
        ;({ stdout } = await executeSandboxCommand({
            sandboxId: machine.vmId,
            sessionId,
            command: LIST_DOWNLOADS_SCRIPT,
            cwd: '/',
            envs: { DIR: DOWNLOADS_DIR },
            timeoutMs: SCRIPT_TIMEOUT_MS,
        }))
    } catch (error) {
        console.warn(`[ScreenFiles] could not list the downloads of ${sessionId}:`, error)
        throw new AppError('Could not read the Downloads folder.', 502)
    }
    return parseDownloadsOutput(stdout)
}

/**
 * One file of ~/Downloads as a stream. Only a regular file right in the folder: a link,
 * a folder or anything else is not found.
 */
const openDownload = async (data: OpenDownload): Promise<OpenedDownload> => {
    const { userId, sessionId, name } = data
    const machine = await loadRunningMachine({ userId, sessionId })

    let stdout: string
    try {
        ;({ stdout } = await executeSandboxCommand({
            sandboxId: machine.vmId,
            sessionId,
            command: CHECK_DOWNLOAD_SCRIPT,
            cwd: '/',
            envs: { DIR: DOWNLOADS_DIR, NAME: name },
            timeoutMs: SCRIPT_TIMEOUT_MS,
        }))
    } catch (error) {
        console.warn(`[ScreenFiles] could not check the download ${name} of ${sessionId}:`, error)
        throw new AppError('Could not read the file from the computer.', 502)
    }

    const sizeBytes = parseCheckedSize(stdout)
    if (sizeBytes === null) throw new AppError('File not found', 404)
    if (sizeBytes > DOWNLOAD_MAX_BYTES) {
        throw new AppError(`This file is larger than ${DOWNLOAD_MAX_MB} MB.`, 413)
    }

    try {
        const stream = await streamSandboxFile({
            sandboxId: machine.vmId,
            path: `${DOWNLOADS_DIR}/${name}`,
        })
        return { name, sizeBytes, stream }
    } catch (error) {
        console.warn(`[ScreenFiles] could not read the download ${name} of ${sessionId}:`, error)
        throw new AppError('Could not read the file from the computer.', 502)
    }
}

export const screenFilesService = {
    listDownloads,
    openDownload,
}
