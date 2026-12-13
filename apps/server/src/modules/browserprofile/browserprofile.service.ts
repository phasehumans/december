import { randomUUID } from 'node:crypto'

import {
    BROWSER_PROFILE_MAX_BYTES,
    BROWSER_PROFILE_MAX_MB,
    browserProfileFileKey,
    browserProfilePrefix,
    browserProfileRepoKey,
} from '@december/shared'

import { AppError } from '../../shared/appError'
import { deleteObject, deletePrefix, putBinaryFile } from '../../shared/project-storage'
import { executeSandboxCommand, streamSandboxFile } from '../platform/platform.utils'
import { NO_MACHINE_MESSAGE, PAUSED_MESSAGE, STARTING_MESSAGE } from '../screen/screen.utils'

import { browserProfileRepository } from './browserprofile.repository'
import {
    REMOVE_TAR_SCRIPT,
    SAVE_PROFILE_SCRIPT,
    formatMb,
    parseSaveOutput,
    profileTarPath,
    readStreamBytes,
    toProfileState,
} from './browserprofile.utils'

import type {
    BrowserProfileSession,
    BrowserProfileSessionRef,
    BrowserProfileState,
    DeleteUserProfiles,
} from './browserprofile.types'

const SAVE_TIMEOUT_MS = 90_000
const SHORT_TIMEOUT_MS = 20_000

export const NO_PROFILE_MESSAGE =
    'There is no browser to save yet. Open Chromium on the computer and sign in first.'
const SAVE_FAILED_MESSAGE = 'Could not save the logins. Try again.'

/** the user's session with its repository key (404 for a session of someone else) */
const requireSession = async (
    data: BrowserProfileSessionRef
): Promise<{ session: BrowserProfileSession; repoKey: string }> => {
    const { userId, sessionId } = data
    const session = await browserProfileRepository.findOwnedSession(sessionId, userId)
    if (!session) throw new AppError('Session not found', 404)
    return { session, repoKey: browserProfileRepoKey(session) }
}

/** whether logins are kept for the repository of this session */
const getProfile = async (data: BrowserProfileSessionRef): Promise<BrowserProfileState> => {
    const { userId, sessionId } = data
    const { repoKey } = await requireSession({ userId, sessionId })
    const row = await browserProfileRepository.findProfile({ userId, repoKey })
    return toProfileState({ repoKey, row })
}

/** removes the tar the save left in the sandbox; a failure only leaves a file in /tmp */
const removeTar = async (data: { sandboxId: string; sessionId: string; out: string }) => {
    const { sandboxId, sessionId, out } = data
    await executeSandboxCommand({
        sandboxId,
        sessionId,
        command: REMOVE_TAR_SCRIPT,
        cwd: '/',
        envs: { OUT: out },
        timeoutMs: SHORT_TIMEOUT_MS,
    }).catch((error: unknown) => {
        console.warn(`[BrowserProfile] could not remove the profile tar (${sessionId}):`, error)
    })
}

/**
 * "Keep logins" (DV2-B): packs the Chromium profile of the running computer (with the
 * cookies it holds in memory), stores it as a private object and keeps one row per user
 * and repository. A second save replaces the first. Nothing of it is logged.
 */
const saveProfile = async (data: BrowserProfileSessionRef): Promise<BrowserProfileState> => {
    const { userId, sessionId } = data
    const { session, repoKey } = await requireSession({ userId, sessionId })
    if (session.sandboxStatus === 'PAUSED') throw new AppError(PAUSED_MESSAGE, 409)
    if (session.sandboxStatus === 'STARTING') throw new AppError(STARTING_MESSAGE, 409)
    if (!session.vmId || session.sandboxStatus !== 'RUNNING') {
        throw new AppError(NO_MACHINE_MESSAGE, 409)
    }
    const sandboxId = session.vmId
    const out = profileTarPath(randomUUID())

    try {
        let output = ''
        try {
            const result = await executeSandboxCommand({
                sandboxId,
                sessionId,
                command: SAVE_PROFILE_SCRIPT,
                cwd: '/',
                envs: { OUT: out },
                timeoutMs: SAVE_TIMEOUT_MS,
            })
            output = result.stdout
        } catch (error) {
            console.warn(`[BrowserProfile] the save script failed (${sessionId}):`, error)
            throw new AppError(SAVE_FAILED_MESSAGE, 502)
        }

        const outcome = parseSaveOutput(output)
        if (outcome.kind === 'none') throw new AppError(NO_PROFILE_MESSAGE, 409)
        if (outcome.kind === 'failed') throw new AppError(SAVE_FAILED_MESSAGE, 502)
        if (outcome.sizeBytes > BROWSER_PROFILE_MAX_BYTES) {
            throw new AppError(
                `The browser profile is ${formatMb(outcome.sizeBytes)}. The most December can keep is ${BROWSER_PROFILE_MAX_MB} MB.`,
                409
            )
        }

        let bytes: Uint8Array | null
        try {
            const stream = await streamSandboxFile({ sandboxId, path: out })
            bytes = await readStreamBytes({ stream, maxBytes: BROWSER_PROFILE_MAX_BYTES })
        } catch (error) {
            console.warn(`[BrowserProfile] could not read the profile tar (${sessionId}):`, error)
            throw new AppError(SAVE_FAILED_MESSAGE, 502)
        }
        if (!bytes) {
            throw new AppError(
                `The browser profile is over ${BROWSER_PROFILE_MAX_MB} MB, the most December can keep.`,
                409
            )
        }
        if (bytes.byteLength === 0) throw new AppError(SAVE_FAILED_MESSAGE, 502)

        const fileKey = browserProfileFileKey(userId, repoKey)
        await putBinaryFile({ key: fileKey, content: bytes, contentType: 'application/gzip' })
        const row = await browserProfileRepository.upsertProfile({
            userId,
            repoKey,
            fileKey,
            sizeBytes: bytes.byteLength,
        })
        return toProfileState({ repoKey, row })
    } finally {
        await removeTar({ sandboxId, sessionId, out })
    }
}

/** "Forget logins": the stored profile, then the row. Nothing kept is not an error */
const forgetProfile = async (data: BrowserProfileSessionRef): Promise<{ saved: false }> => {
    const { userId, sessionId } = data
    const { repoKey } = await requireSession({ userId, sessionId })
    const row = await browserProfileRepository.findProfile({ userId, repoKey })
    if (row) {
        await deleteObject(row.fileKey)
        await browserProfileRepository.deleteProfile({ userId, repoKey })
    }
    return { saved: false }
}

/**
 * Every kept login of a user, the stored files and the rows (account delete: logins are
 * secrets, so they go at once, not after the 90 days). Throws when the files cannot go.
 */
const deleteUserProfiles = async (data: DeleteUserProfiles) => {
    const { userId } = data
    await deletePrefix(browserProfilePrefix(userId))
    await browserProfileRepository.deleteUserProfiles(userId)
}

export const browserProfileService = {
    getProfile,
    saveProfile,
    forgetProfile,
    deleteUserProfiles,
}
