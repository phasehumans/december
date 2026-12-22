import { randomUUID } from 'node:crypto'

import { e2bEnvTag } from '@december/shared'
import { Sandbox } from 'e2b'

import { gitAuthEnv, resolveGitToken, toRepoPath } from './git-remote'
import { waitUntilReady } from './redis-subscriber'
import { cloneRepo, updateRepo, emptyWorkspace } from './repo-clone'
import { loadRepoSetup } from './repo-setup'
import { accountHasRoom, usableSnapshot } from './repo-snapshot'

import type { ReadyClient } from './redis-subscriber'
import type { GitProviderName } from '@december/shared/git'

/**
 * F9: a computer that starts while the user still writes the prompt. The web asks for it when
 * a repository is picked and the text has begun; the next new session of that user on that
 * repository takes it. Nobody took it after WARM_KEEP_MS: it is stopped. It holds the clone
 * and nothing else: the secrets go in when a session takes it.
 */

export const WARM_KEEP_MS = 5 * 60_000
/** a repository read this short ago is used as it is, without another fetch */
export const WARM_FRESH_MS = 2 * 60_000
/** a start that is still cloning is waited for this long, then the session makes its own */
export const WARM_WAIT_MS = 30_000
const BUILDING_SECONDS = 120
const POLL_MS = 250

export const warmComputersOn = (): boolean =>
    process.env.WARM_COMPUTERS?.trim().toLowerCase() !== 'off'

export interface WarmRedis extends Partial<ReadyClient> {
    get: (key: string) => Promise<string | null>
    set: (...args: any[]) => Promise<unknown>
    eval: (...args: any[]) => Promise<unknown>
}

export interface WarmRequest {
    userId: string
    repoUrl: string
    gitProvider: GitProviderName
    branch?: string | null
}

export interface WarmComputer {
    sandboxId: string
    /** the packages came with the image it started from */
    hasInstall: boolean
    /** the lockfile changed after the image was made: the install runs again */
    lockfilesChanged: boolean
    /** the branch it is on, and when it was read from the git host (epoch ms) */
    branch: string | null
    readAt: number
}

// one per user: a second repository replaces nothing, it is not started
const warmKey = (userId: string): string => `warm_computer:${userId}`

type Slot =
    | { state: 'building'; token: string; repo: string }
    | ({ state: 'ready'; token: string; repo: string } & WarmComputer)

const readSlot = (value: string | null): Slot | null => {
    if (!value) return null
    try {
        return JSON.parse(value) as Slot
    } catch {
        // not a slot this version wrote: as if it was not there
        return null
    }
}

const repoOf = (data: { repoUrl: string; gitProvider: GitProviderName }): string | null => {
    const path = toRepoPath({ repoUrl: data.repoUrl, provider: data.gitProvider })
    return path ? `${data.gitProvider}:${path.toLowerCase()}` : null
}

// changes the slot only while it is still ours: a session or a newer start may hold it
const REPLACE_MINE =
    'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("set", KEYS[1], ARGV[2], "PX", ARGV[3]) else return false end'
const DELETE_MINE =
    'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end'

const killComputer = async (sandboxId: string): Promise<void> => {
    await Sandbox.kill(sandboxId, { apiKey: process.env.E2B_API_KEY }).catch((error: unknown) => {
        // the daily sweep of stray computers finds it
        console.warn('[WARM] could not stop a computer:', (error as Error)?.message)
    })
}

/** the computer itself: from the image of the repository when there is one, with the clone */
const makeComputer = async (data: {
    request: WarmRequest
    repoPath: string
    template: string
}): Promise<WarmComputer> => {
    const { request, repoPath, template } = data
    const { userId, repoUrl, gitProvider, branch } = request
    const [setup, token] = await Promise.all([
        loadRepoSetup({ userId, gitProvider, repoPath }),
        resolveGitToken({ userId, provider: gitProvider, repoPath }),
    ])
    const image = usableSnapshot({ setup, template })
    const create = (from: string) =>
        Sandbox.create({
            apiKey: process.env.E2B_API_KEY,
            template: from,
            timeoutMs: WARM_KEEP_MS + BUILDING_SECONDS * 1000,
            // a session may take it, and a session's computer must never be deleted by a timeout
            lifecycle: { onTimeout: 'pause' },
            metadata: { env: e2bEnvTag(), kind: 'warm', userId },
        })
    let hasInstall = Boolean(image)
    let lockfilesChanged = false
    const sandbox = image
        ? await create(image.snapshotId).catch(() => {
              // the image is gone: the session's own start clears the row
              hasInstall = false
              return create(template)
          })
        : await create(template)
    try {
        const envs = gitAuthEnv({ token, provider: gitProvider })
        const readAt = Date.now()
        const hasRepo = await sandbox.files.exists('/workspace/.git')
        const updated = hasRepo
            ? await updateRepo({ sandbox, cloneUrl: repoUrl, branch, envs, token })
            : null
        if (!updated) {
            hasInstall = false
            if (hasRepo) await emptyWorkspace(sandbox)
            await cloneRepo({
                sandbox,
                cloneUrl: repoUrl,
                repoLabel: repoPath,
                branch,
                envs,
                token,
                shallow: true,
            })
        } else {
            // the session compares with this commit, so it cannot see this change itself
            lockfilesChanged = updated.lockfilesChanged
        }
        return {
            sandboxId: sandbox.sandboxId,
            hasInstall,
            lockfilesChanged,
            branch: branch ?? null,
            readAt,
        }
    } catch (error) {
        await killComputer(sandbox.sandboxId)
        throw error
    }
}

/** the `warm` job. never throws: a session without a warm computer starts its own */
export const startWarmComputer = async (data: {
    request: WarmRequest
    template: string
    redis: WarmRedis
    make?: typeof makeComputer
    kill?: typeof killComputer
    hasRoom?: () => Promise<boolean>
    keepMs?: number
}): Promise<'READY' | 'SKIPPED' | 'FAILED'> => {
    const { request, template, redis } = data
    const { make = makeComputer, kill = killComputer, hasRoom = accountHasRoom } = data
    const { keepMs = WARM_KEEP_MS } = data
    const repo = repoOf(request)
    if (!warmComputersOn() || !repo) return 'SKIPPED'
    const key = warmKey(request.userId)
    const token = randomUUID()
    const building = JSON.stringify({ state: 'building', token, repo } satisfies Slot)
    try {
        // the first command of a new worker finds a connection that is still opening
        if (!(await waitUntilReady(redis as ReadyClient))) throw new Error('redis is not ready')
        if (!(await hasRoom())) return 'SKIPPED'
        if ((await redis.set(key, building, 'EX', BUILDING_SECONDS, 'NX')) !== 'OK') {
            return 'SKIPPED'
        }
    } catch (error) {
        console.warn('[WARM] not started:', (error as Error)?.message)
        return 'SKIPPED'
    }

    let computer: WarmComputer
    try {
        const repoPath = toRepoPath({ repoUrl: request.repoUrl, provider: request.gitProvider })!
        computer = await make({ request, repoPath, template })
    } catch (error) {
        console.warn('[WARM] the computer did not start:', (error as Error)?.message)
        await redis.eval(DELETE_MINE, 1, key, building).catch(() => {
            // the slot runs out by itself
        })
        return 'FAILED'
    }

    const ready = JSON.stringify({ state: 'ready', token, repo, ...computer } satisfies Slot)
    const stored = await redis
        .eval(REPLACE_MINE, 1, key, building, ready, String(keepMs + 60_000))
        .catch(() => null)
    if (!stored) {
        // the session that waited gave up: nobody can take this computer any more
        await kill(computer.sandboxId)
        return 'FAILED'
    }
    const timer = setTimeout(() => {
        void redis.eval(DELETE_MINE, 1, key, ready).then(
            (deleted) => (deleted ? kill(computer.sandboxId) : undefined),
            (error: unknown) => {
                console.warn('[WARM] could not end the wait:', (error as Error)?.message)
            }
        )
    }, keepMs)
    timer.unref?.()
    return 'READY'
}

/** the warm computer for a new session of this user on this repository, taken once, or null */
export const takeWarmComputer = async (data: {
    request: WarmRequest
    redis: WarmRedis
    waitMs?: number
    sleep?: (ms: number) => Promise<void>
}): Promise<WarmComputer | null> => {
    const { request, redis, waitMs = WARM_WAIT_MS } = data
    const { sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) } = data
    const repo = repoOf(request)
    if (!warmComputersOn() || !repo) return null
    const key = warmKey(request.userId)
    try {
        if (!(await waitUntilReady(redis as ReadyClient))) return null
        for (let waited = 0; ; waited += POLL_MS) {
            const value = await redis.get(key)
            const slot = readSlot(value)
            if (!slot || slot.repo !== repo) return null
            if (slot.state === 'ready') {
                // only one session gets it, also when the keep time ends right now
                const mine = await redis.eval(DELETE_MINE, 1, key, value)
                if (!mine) return null
                const { state: _state, token: _token, repo: _repo, ...computer } = slot
                return computer
            }
            if (waited >= waitMs) {
                await redis.eval(DELETE_MINE, 1, key, value)
                return null
            }
            await sleep(POLL_MS)
        }
    } catch (error) {
        console.warn('[WARM] could not take a computer:', (error as Error)?.message)
        return null
    }
}
