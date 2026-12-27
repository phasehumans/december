import { prisma } from '@december/database'
import { e2bEnvTag, workspaceExcludeCommand } from '@december/shared'
import { Sandbox } from 'e2b'

import { gitAuthEnv, resolveGitToken } from './git-remote'
import { cloneRepo } from './repo-clone'
import {
    installCommandsFor,
    loadRepoSetup,
    repoSetupWhere,
    runSetupCommands,
    setupKey,
} from './repo-setup'

import type { RepoRef, RepoSetup } from './repo-setup'

/**
 * F8: a kept computer image for one user and one repository, with the clone and its packages.
 * A new session starts from it and only fetches the newest commits (repo-clone.ts updateRepo).
 *
 * The image is made in a computer of its own, never from a session: no secret of the user,
 * no chat and no unfinished work can be in it. The git token goes with the clone command
 * only. The row belongs to one user, and every start fetches with that user's token of the
 * moment, so a user who lost access to the repository cannot use the old copy.
 */

/** an image older than this is made again after the next start that used it */

/**
 * A clean tree, written to the disk, so a later start does not have to look (updateRepo).
 * Tracked files go back to the commit. Files the setup made (a config.local.json that is not
 * in .gitignore) stay, left out of git: a session from the image skips the setup, so it needs
 * them. No `git clean`, which would delete them.
 */
export const SNAPSHOT_TIDY_COMMAND =
    "git reset -q --hard && git ls-files --others --exclude-standard | sed 's|^|/|' >> .git/info/exclude && sync"

export const SNAPSHOT_FRESH_MS = 24 * 60 * 60_000
/** an image older than this is not used at all */
export const SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60_000
/** an image nobody used for this long is deleted */
export const SNAPSHOT_UNUSED_MS = 14 * 24 * 60 * 60_000
/** a repository gets an image from its second session on, or when it has saved commands */
export const SNAPSHOT_MIN_SESSIONS = 2
/**
 * An image is kept only when its install takes this long. Measured on E2B (2026-12-22): a
 * start from an image is about 10 s slower than a new computer with a short clone, because
 * its disk is read on first use. It pays off only by the install it saves
 */
export const SNAPSHOT_MIN_INSTALL_MS = 20_000
const BUILD_TIMEOUT_MS = 20 * 60_000
// also after a build that kept nothing: it is not tried on every start
const BUILD_LOCK_SECONDS = 12 * 60 * 60

export const repoSnapshotsOn = (): boolean =>
    process.env.REPO_SNAPSHOTS?.trim().toLowerCase() !== 'off'

interface LockRedis {
    status?: string
    set: (...args: any[]) => Promise<unknown>
}

/** the image a new session can start from, or null */
export const usableSnapshot = (data: {
    setup: RepoSetup | null
    template: string
    now?: number
}): { snapshotId: string } | null => {
    const { setup, template, now = Date.now() } = data
    if (!setup?.snapshotId || !setup.snapshotKey || !setup.snapshotAt) return null
    if (now - setup.snapshotAt.getTime() > SNAPSHOT_MAX_AGE_MS) return null
    const key = setupKey({ template, commands: setup.commands })
    return setup.snapshotKey === key ? { snapshotId: setup.snapshotId } : null
}

export const needsSnapshot = (data: {
    setup: RepoSetup | null
    template: string
    sessions: number
    now?: number
}): boolean => {
    const { setup, template, sessions, now = Date.now() } = data
    const wanted = (setup?.commands.length ?? 0) > 0 || sessions >= SNAPSHOT_MIN_SESSIONS
    if (!wanted) return false
    if (!usableSnapshot({ setup, template, now })) return true
    return now - setup!.snapshotAt!.getTime() > SNAPSHOT_FRESH_MS
}

/** the name E2B keeps the image under: the env first, so the sweep never crosses envs */
const namePrefix = (): string =>
    `december-repo-${e2bEnvTag()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')}-`

const deleteSnapshot = async (snapshotId: string): Promise<boolean> => {
    try {
        await Sandbox.deleteSnapshot(snapshotId, { apiKey: process.env.E2B_API_KEY })
        return true
    } catch (error) {
        console.warn('[REPO SNAPSHOT] could not delete an image:', (error as Error)?.message)
        return false
    }
}

/** a start could not use the image: the row forgets it, and the next start makes a new one */
export const forgetSnapshot = async (data: { ref: RepoRef; snapshotId: string }): Promise<void> => {
    const { ref, snapshotId } = data
    await prisma.repositorySetup
        .updateMany({
            where: {
                userId: ref.userId,
                gitProvider: ref.gitProvider,
                repoFullName: ref.repoPath.toLowerCase(),
                snapshotId,
            },
            data: { snapshotId: null, snapshotKey: null, snapshotAt: null },
        })
        .catch((error: unknown) => {
            console.warn('[REPO SNAPSHOT] could not forget an image:', (error as Error)?.message)
        })
    await deleteSnapshot(snapshotId)
}

export const markSnapshotUsed = async (ref: RepoRef): Promise<void> => {
    await prisma.repositorySetup
        .update({ where: repoSetupWhere(ref), data: { snapshotUsedAt: new Date() } })
        .catch((error: unknown) => {
            console.warn('[REPO SNAPSHOT] could not mark the use:', (error as Error)?.message)
        })
}

/** true when the E2B account has room for a computer that no user waits for (L1) */
export const accountHasRoom = async (spare = 2): Promise<boolean> => {
    const cap = Number(process.env.E2B_MAX_RUNNING) || 0
    if (cap <= 0) return true
    const running = await prisma.session.count({
        where: { sandboxStatus: { in: ['RUNNING', 'STARTING'] } },
    })
    return running + spare < cap
}

/** makes the image in a new computer, saves it on the row and stops the computer */
const buildSnapshot = async (data: {
    ref: RepoRef
    repoUrl: string
    template: string
}): Promise<void> => {
    const { ref, repoUrl, template } = data
    const apiKey = process.env.E2B_API_KEY
    const started = Date.now()
    const setup = await loadRepoSetup(ref)
    const token = await resolveGitToken({
        userId: ref.userId,
        provider: ref.gitProvider,
        repoPath: ref.repoPath,
    })
    const sandbox = await Sandbox.create({
        apiKey,
        template,
        timeoutMs: BUILD_TIMEOUT_MS,
        // a worker that stops in the middle leaves nothing behind
        lifecycle: { onTimeout: 'kill' },
        metadata: { env: e2bEnvTag(), kind: 'repo-snapshot', userId: ref.userId },
    })
    try {
        await cloneRepo({
            sandbox,
            cloneUrl: repoUrl,
            repoLabel: ref.repoPath,
            envs: gitAuthEnv({ token, provider: ref.gitProvider }),
            token,
        })
        // the folders of the install are left out of git before `git clean` of a later start
        await sandbox.commands.run(workspaceExcludeCommand(), { cwd: '/workspace' })
        const saved = setup?.commands ?? []
        const commands = await installCommandsFor({ sandbox, saved })
        const installStarted = Date.now()
        const result = await runSetupCommands({ sandbox, commands })
        const installMs = Date.now() - installStarted
        if (!result.ok || installMs < SNAPSHOT_MIN_INSTALL_MS) {
            // commands that need a secret fail here, and the session runs them itself. the
            // text is not logged: it is the user's output
            console.log(
                `[REPO SNAPSHOT] no image kept: install ${result.ok ? 'done' : 'failed'} in ${installMs} ms`
            )
            return
        }
        await sandbox.commands.run(SNAPSHOT_TIDY_COMMAND, { cwd: '/workspace' })
        const row = await prisma.repositorySetup.upsert({
            where: repoSetupWhere(ref),
            create: {
                userId: ref.userId,
                gitProvider: ref.gitProvider,
                repoFullName: ref.repoPath.toLowerCase(),
            },
            update: {},
            select: { id: true, snapshotId: true },
        })
        const image = await sandbox.createSnapshot({ name: `${namePrefix()}${row.id}`, apiKey })
        await prisma.repositorySetup.update({
            where: { id: row.id },
            data: {
                snapshotId: image.snapshotId,
                snapshotKey: setupKey({ template, commands: saved }),
                snapshotAt: new Date(),
                snapshotUsedAt: new Date(),
            },
        })
        if (row.snapshotId && row.snapshotId !== image.snapshotId) {
            await deleteSnapshot(row.snapshotId)
        }
        console.log(`[REPO SNAPSHOT] made an image in ${Date.now() - started} ms`)
    } finally {
        await sandbox.kill().catch((error: unknown) => {
            console.warn('[REPO SNAPSHOT] could not stop the builder:', (error as Error)?.message)
        })
    }
}

/**
 * After a start: makes the image of this repository in the background when it is missing or
 * old. One build at a time per repository, over all workers. Never throws.
 */
export const refreshSnapshot = async (data: {
    ref: RepoRef
    repoUrl: string
    template: string
    redis: LockRedis
    build?: typeof buildSnapshot
    hasRoom?: () => Promise<boolean>
}): Promise<boolean> => {
    const { ref, repoUrl, template, redis, build = buildSnapshot } = data
    const { hasRoom = accountHasRoom } = data
    if (!repoSnapshotsOn()) return false
    try {
        const slash = ref.repoPath.lastIndexOf('/')
        const [setup, sessions] = await Promise.all([
            loadRepoSetup(ref),
            prisma.session.count({
                where: {
                    userId: ref.userId,
                    gitProvider: ref.gitProvider,
                    githubRepoOwner: {
                        equals: ref.repoPath.slice(0, slash),
                        mode: 'insensitive',
                    },
                    githubRepoName: { equals: ref.repoPath.slice(slash + 1), mode: 'insensitive' },
                },
            }),
        ])
        if (!needsSnapshot({ setup, template, sessions })) return false
        if (!(await hasRoom())) return false
        const lock = `repo_snapshot:${ref.userId}:${ref.gitProvider}:${ref.repoPath.toLowerCase()}`
        const mine = await redis.set(lock, '1', 'EX', BUILD_LOCK_SECONDS, 'NX')
        if (mine !== 'OK') return false
        await build({ ref, repoUrl, template })
        return true
    } catch (error) {
        console.warn('[REPO SNAPSHOT] no image was made:', (error as Error)?.message)
        return false
    }
}

/**
 * Deletes the images nobody used for two weeks, and the images whose row is gone (the user
 * deleted the account). Only images of this env, by their name.
 */
export const sweepSnapshots = async (now = new Date()): Promise<{ deleted: number }> => {
    let deleted = 0
    const old = await prisma.repositorySetup.findMany({
        where: {
            snapshotId: { not: null },
            snapshotUsedAt: { lt: new Date(now.getTime() - SNAPSHOT_UNUSED_MS) },
        },
        select: { id: true, snapshotId: true },
        take: 200,
    })
    for (const row of old) {
        if (!(await deleteSnapshot(row.snapshotId!))) continue
        await prisma.repositorySetup.update({
            where: { id: row.id },
            data: { snapshotId: null, snapshotKey: null, snapshotAt: null },
        })
        deleted++
    }

    const prefix = namePrefix()
    const pages = Sandbox.listSnapshots({ apiKey: process.env.E2B_API_KEY })
    while (pages.hasNext) {
        for (const image of await pages.nextItems()) {
            const name = [image.snapshotId, ...image.names]
                .map((full) => full.split('/').pop()!.split(':')[0]!)
                .find((short) => short.startsWith(prefix))
            if (!name) continue
            const row = await prisma.repositorySetup.findUnique({
                where: { id: name.slice(prefix.length) },
                select: { id: true },
            })
            if (!row && (await deleteSnapshot(image.snapshotId))) deleted++
        }
    }
    return { deleted }
}
