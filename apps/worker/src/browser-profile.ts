/**
 * "Keep logins" (DV2-B), the worker's part: a new sandbox of a session starts with the
 * Chromium profile the user kept for the session's repository (the server saves it), so
 * the sign-ins the agent made (with codes asked by ask_question) are there again. It runs
 * when the sandbox is made, before any Chromium opens. Logins are secrets: nothing of the
 * profile is logged.
 */
import { randomUUID } from 'node:crypto'

import { prisma } from '@december/database'
import {
    BROWSER_PROFILE_DIR,
    BROWSER_PROFILE_MAX_BYTES,
    browserProfileRepoKey,
} from '@december/shared'

import { loadAttachmentBytes } from './attachments'

import type { BrowserProfileSessionRepo } from '@december/shared'

const RESTORE_MARKER = 'DECEMBER_PROFILE_RESTORE:'

/**
 * Unpacks $TAR into the profile folder (700) and removes it. A profile that is there
 * already (a browser started first) is never replaced.
 */
export const RESTORE_PROFILE_SCRIPT = [
    `PROFILE=${BROWSER_PROFILE_DIR}`,
    'umask 077',
    `if [ -d "$PROFILE/Default" ]; then rm -f "$TAR"; echo '${RESTORE_MARKER}kept'; exit 0; fi`,
    'mkdir -p "$PROFILE" && chmod 700 "$PROFILE"',
    'tar -xzf "$TAR" -C "$PROFILE" --no-same-owner >/dev/null 2>&1',
    'CODE=$?',
    'rm -f "$TAR"',
    `if [ "$CODE" -ne 0 ]; then rm -rf "$PROFILE"; echo '${RESTORE_MARKER}failed'; exit 0; fi`,
    `echo '${RESTORE_MARKER}ok'`,
    'exit 0',
].join('\n')

export type RestoreOutcome = 'none' | 'ok' | 'kept' | 'failed'

export const parseRestoreOutput = (output: string): Exclude<RestoreOutcome, 'none'> => {
    const line = output
        .split('\n')
        .map((part) => part.trim())
        .find((part) => part.startsWith(RESTORE_MARKER))
    const value = line?.slice(RESTORE_MARKER.length)
    return value === 'ok' || value === 'kept' ? value : 'failed'
}

/** the session's owner and repository, and the kept profile of that pair */
export type BrowserProfileStore = {
    findSession: (
        sessionId: string
    ) => Promise<(BrowserProfileSessionRepo & { userId: string }) | null>
    findProfile: (data: {
        userId: string
        repoKey: string
    }) => Promise<{ fileKey: string; sizeBytes: number } | null>
    load: (key: string) => Promise<Uint8Array | null>
}

export const prismaBrowserProfileStore: BrowserProfileStore = {
    findSession: (sessionId) =>
        prisma.session.findUnique({
            where: { id: sessionId },
            select: {
                userId: true,
                gitProvider: true,
                githubRepoOwner: true,
                githubRepoName: true,
                repoUrl: true,
                githubRepoUrl: true,
            },
        }),
    findProfile: ({ userId, repoKey }) =>
        prisma.browserProfile.findUnique({
            where: { userId_repoKey: { userId, repoKey } },
            select: { fileKey: true, sizeBytes: true },
        }),
    load: loadAttachmentBytes,
}

/**
 * Puts the kept profile of the session's user and repository into a new sandbox. It never
 * throws and never fails the sandbox: with no kept profile, or on any error, the browser
 * starts as it always did.
 */
export const restoreBrowserProfile = async (data: {
    sandbox: any
    sessionId: string
    store?: BrowserProfileStore
}): Promise<RestoreOutcome> => {
    const { sandbox, sessionId, store = prismaBrowserProfileStore } = data
    try {
        if (!sandbox?.files?.write || !sandbox?.commands?.run) return 'none'
        const session = await store.findSession(sessionId)
        if (!session) return 'none'
        const repoKey = browserProfileRepoKey(session)
        const profile = await store.findProfile({ userId: session.userId, repoKey })
        if (!profile) return 'none'

        const bytes = await store.load(profile.fileKey)
        if (!bytes || bytes.byteLength === 0 || bytes.byteLength > BROWSER_PROFILE_MAX_BYTES) {
            console.warn(`[BrowserProfile] the kept profile of session ${sessionId} is not usable`)
            return 'failed'
        }

        const tar = `/tmp/december-profile-restore-${randomUUID()}.tar.gz`
        // a copy with its own buffer, the form the sandbox api takes
        await sandbox.files.write(tar, new Uint8Array(bytes).buffer)
        const result = await sandbox.commands.run(RESTORE_PROFILE_SCRIPT, {
            cwd: '/',
            envs: { TAR: tar },
            timeoutMs: 60_000,
        })
        const outcome = parseRestoreOutput(String(result?.stdout ?? ''))
        console.log(`[BrowserProfile] kept logins for session ${sessionId}: ${outcome}`)
        return outcome
    } catch (error) {
        console.warn(
            `[BrowserProfile] could not restore the kept logins of session ${sessionId}:`,
            (error as Error)?.message || 'unknown error'
        )
        return 'failed'
    }
}
