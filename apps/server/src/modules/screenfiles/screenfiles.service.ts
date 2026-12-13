import { randomUUID } from 'node:crypto'

import { SCREEN_FILE_MAX_BYTES, SCREEN_FILE_MAX_MB, safeAttachmentName } from '@december/shared'

import { redisClient } from '../../config/redis'
import { AppError } from '../../shared/appError'
import {
    executeSandboxCommand,
    streamSandboxFile,
    writeSandboxBytes,
} from '../platform/platform.utils'

import { screenFilesRepository } from './screenfiles.repository'
import {
    CHECK_DOWNLOAD_SCRIPT,
    DESKTOP_DIR,
    DOWNLOAD_MAX_BYTES,
    DOWNLOAD_MAX_MB,
    DOWNLOADS_DIR,
    LIST_DOWNLOADS_SCRIPT,
    PUT_ON_DESKTOP_SCRIPT,
    REMOVE_TMP_SCRIPT,
    desktopNameCandidates,
    parseCheckedSize,
    parseDownloadsOutput,
    parseSavedName,
    screenFileNotice,
} from './screenfiles.utils'

import type {
    DesktopFile,
    DownloadFile,
    OpenDownload,
    OpenedDownload,
    PutFileOnDesktop,
    SaveScreenNotice,
    ScreenMachine,
    ScreenNoticeMessage,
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

/** the chat row, saved and sent to the open tabs. it never fails the upload */
const saveNotice = async (data: SaveScreenNotice): Promise<ScreenNoticeMessage | null> => {
    const { sessionId, name, path } = data
    const { content, blocks } = screenFileNotice({ name, path })
    try {
        const row = await screenFilesRepository.appendNotice({ sessionId, content, blocks })
        const message: ScreenNoticeMessage = {
            id: row.id,
            role: 'SYSTEM',
            content: row.content,
            status: row.status,
            sequence: row.sequence,
            blocks,
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
        }
        if (redisClient) {
            await redisClient
                .publish(
                    `session_events:${sessionId}`,
                    JSON.stringify({ type: 'ChatNotice', sessionId, message })
                )
                .catch((error: unknown) => {
                    console.warn('[ScreenFiles] could not send the chat row to open tabs:', error)
                })
        }
        return message
    } catch (error) {
        console.warn(`[ScreenFiles] could not save the chat row of session ${sessionId}:`, error)
        return null
    }
}

/**
 * Puts a dropped file on the Desktop of the session machine (RC5-A). The name is made
 * safe and never overwrites a file there: report.pdf, report-2.pdf, report-3.pdf. The
 * chat gets a row, so the agent knows about the file.
 */
const putFileOnDesktop = async (data: PutFileOnDesktop): Promise<DesktopFile> => {
    const { userId, sessionId, name, content } = data

    if (content.length === 0) throw new AppError('the file is empty', 400)
    if (content.length > SCREEN_FILE_MAX_BYTES) {
        throw new AppError(`the file is larger than ${SCREEN_FILE_MAX_MB} MB`, 413)
    }

    const machine = await loadRunningMachine({ userId, sessionId })
    const safeName = safeAttachmentName(name)
    // hidden, beside the Desktop, so the move is a link on the same file system
    const tmpPath = `${DESKTOP_DIR}/.december-drop-${randomUUID()}`
    const envs = {
        DIR: DESKTOP_DIR,
        TMP: tmpPath,
        NAMES: desktopNameCandidates(safeName).join('\n'),
    }

    let stdout: string
    try {
        await writeSandboxBytes({ sandboxId: machine.vmId, path: tmpPath, content })
        ;({ stdout } = await executeSandboxCommand({
            sandboxId: machine.vmId,
            sessionId,
            command: PUT_ON_DESKTOP_SCRIPT,
            cwd: '/',
            envs,
            timeoutMs: SCRIPT_TIMEOUT_MS,
        }))
    } catch (error) {
        console.warn(
            `[ScreenFiles] could not put ${safeName} on the Desktop of ${sessionId}:`,
            error
        )
        await executeSandboxCommand({
            sandboxId: machine.vmId,
            sessionId,
            command: REMOVE_TMP_SCRIPT,
            cwd: '/',
            envs: { TMP: tmpPath },
            timeoutMs: SCRIPT_TIMEOUT_MS,
        }).catch((cleanupError: unknown) => {
            console.warn(
                '[ScreenFiles] could not remove the upload left beside the Desktop:',
                cleanupError
            )
        })
        throw new AppError('Could not put the file on the computer.', 502)
    }

    const savedName = parseSavedName(stdout)
    if (!savedName) {
        throw new AppError('The Desktop has too many files with this name.', 409)
    }
    const path = `${DESKTOP_DIR}/${savedName}`
    const notice = await saveNotice({ sessionId, name: savedName, path })
    return { name: savedName, path, notice }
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
    putFileOnDesktop,
    listDownloads,
    openDownload,
}
