import { isValidBranchName, workspaceExcludeCommand } from '@december/shared'

import { capDiffText, fileStub, fitsLimits, folderStub, planDiff, toEntries } from './diff-limits'
import { shellQuote } from './shell-quote'

/**
 * The diff of the changes tab (#654): the working tree against the merge base with the
 * branch the session started from, so the diff stays the same after December commits for
 * a pull request. December commits at the end of every turn, so the diff never falls back
 * to `git diff HEAD` while a better base is there: the commit the sandbox started from
 * (SESSION_START_REF), or the empty tree in a session with no repository.
 */

type SandboxLike = {
    commands?: {
        run: (
            cmd: string,
            opts?: { cwd?: string; timeoutMs?: number }
        ) => Promise<{ exitCode?: number; stdout?: string; stderr?: string } | null | undefined>
    }
}

const WORKSPACE = '/workspace'
const FETCH_TIMEOUT_MS = 30_000
// a shallow clone gets this many commits of the base, then this many more once
const SHALLOW_FETCH_DEPTH = 50
const SHALLOW_DEEPEN_BY = 200
// a fetch for the base is tried again after this long, not on every tool call
const FETCH_RETRY_MS = 5 * 60_000
const MAX_FETCH_MARKS = 1000
const triedBaseFetch = new Map<string, number>()
const triedDeepen = new Map<string, number>()

/** the commit a new sandbox started from, before the task branch and any turn */
export const SESSION_START_REF = 'refs/december/start'

/**
 * Marks HEAD as the start of the session, once per sandbox. Run after the clone and before
 * the task branch is restored. A repo with no commit yet (a session with no repository)
 * cannot be marked, and the diff then starts from the empty tree.
 */
export const markSessionStartCommand = (): string =>
    `git rev-parse --verify --quiet ${SESSION_START_REF} >/dev/null || ` +
    `git update-ref ${SESSION_START_REF} HEAD`

/** the output of a command, or null when it failed (e2b throws on a non-zero exit) */
const run = async (
    sandbox: SandboxLike,
    cmd: string,
    timeoutMs?: number
): Promise<string | null> => {
    try {
        const res = await sandbox.commands!.run(cmd, {
            cwd: WORKSPACE,
            ...(timeoutMs ? { timeoutMs } : {}),
        })
        if (res?.exitCode) return null
        return res?.stdout || ''
    } catch {
        // a failed git step: the caller takes the fallback
        return null
    }
}

/** true the first time per key and again after FETCH_RETRY_MS, so a missing base is not
 * asked on every tool call, and a fetch that failed once (a timeout, an old token) is tried
 * again on a later turn */
const firstTry = (marks: Map<string, number>, key: string): boolean => {
    const now = Date.now()
    const last = marks.get(key)
    if (last !== undefined && now - last < FETCH_RETRY_MS) return false
    if (marks.size >= MAX_FETCH_MARKS) marks.clear()
    marks.set(key, now)
    return true
}

/** the fetch of one branch into origin/<base>, with a depth only for a shallow clone */
export const fetchBaseCommand = (base: string): string => {
    const refspec = shellQuote(`+refs/heads/${base}:refs/remotes/origin/${base}`)
    const fetch = 'GIT_TERMINAL_PROMPT=0 git fetch --quiet --no-tags'
    return (
        `if [ "$(git rev-parse --is-shallow-repository)" = true ]; ` +
        `then ${fetch} --depth=${SHALLOW_FETCH_DEPTH} origin ${refspec}; ` +
        `else ${fetch} origin ${refspec}; fi`
    )
}

/** more history for a shallow clone, so merge-base can reach the fork point */
export const deepenBaseCommand = (base: string): string => {
    const refspec = shellQuote(`+refs/heads/${base}:refs/remotes/origin/${base}`)
    return (
        `[ "$(git rev-parse --is-shallow-repository)" = true ] && ` +
        `GIT_TERMINAL_PROMPT=0 git fetch --quiet --no-tags --deepen=${SHALLOW_DEEPEN_BY} origin ${refspec}`
    )
}

const SHA = /^[0-9a-f]{40,64}$/

/** the merge base of HEAD and origin/<base>, fetching the base once when it is missing */
const findMergeBase = async (data: {
    sandbox: SandboxLike
    sessionId: string
    base: string
}): Promise<string | null> => {
    const { sandbox, sessionId, base } = data
    if (!isValidBranchName(base)) return null
    const remoteRef = `refs/remotes/origin/${base}`
    const key = `${sessionId}:${base}`

    const hasBase = async () =>
        (await run(
            sandbox,
            `git rev-parse --verify --quiet ${shellQuote(`${remoteRef}^{commit}`)}`
        )) !== null
    if (!(await hasBase())) {
        if (!firstTry(triedBaseFetch, key)) return null
        await run(sandbox, fetchBaseCommand(base), FETCH_TIMEOUT_MS)
        if (!(await hasBase())) return null
    }

    const mergeBase = async () => {
        const out = (await run(sandbox, `git merge-base HEAD ${shellQuote(remoteRef)}`))?.trim()
        return out && SHA.test(out) ? out : null
    }
    const found = await mergeBase()
    if (found) return found
    // a shallow clone may stop before the fork point: fetch more of the base once
    if (!firstTry(triedDeepen, key)) return null
    await run(sandbox, deepenBaseCommand(base), FETCH_TIMEOUT_MS)
    return await mergeBase()
}

/** a full object id from a git command, or null */
const readSha = async (sandbox: SandboxLike, cmd: string): Promise<string | null> => {
    const out = (await run(sandbox, cmd))?.trim()
    return out && SHA.test(out) ? out : null
}

/** true when the repo has an origin: a session with a repository */
const hasOrigin = async (sandbox: SandboxLike): Promise<boolean> =>
    Boolean((await run(sandbox, 'git remote get-url origin'))?.trim())

/**
 * The diff for the changes tab. `git add -N .` first, so new files show. Against the first
 * base there is: the merge base with origin/<base>, the commit the sandbox started from,
 * the empty tree in a repo with no origin (every commit there is the session's). Else
 * `git diff HEAD`, else `git diff`.
 */
export const readBranchDiff = async (data: {
    sandbox: SandboxLike
    sessionId: string
    baseBranch: string
}): Promise<string> => {
    const { sandbox, sessionId, baseBranch } = data
    // the venv, node_modules and caches the session's tools make are no change to review:
    // they go to .git/info/exclude first. Then intent-to-add, so new files appear in git diff
    await run(sandbox, `${workspaceExcludeCommand()}; git add -N .`)

    const origin = await hasOrigin(sandbox)
    const bases = [
        () => (origin ? findMergeBase({ sandbox, sessionId, base: baseBranch }) : null),
        () => readSha(sandbox, `git rev-parse --verify --quiet ${SESSION_START_REF}^{commit}`),
        () => (origin ? null : readSha(sandbox, 'git hash-object -t tree /dev/null')),
    ]
    for (const readBase of bases) {
        const base = await readBase()
        if (!base) continue
        const diff = await readLimitedDiff(sandbox, base)
        if (diff !== null) return diff
    }
    const headDiff = await readLimitedDiff(sandbox, 'HEAD')
    if (headDiff !== null) return headDiff
    return (await readLimitedDiff(sandbox, null)) ?? ''
}

// the paths of one `git diff -- <paths>` call, so the command stays short
const PATHS_PER_CALL = 100

/**
 * `git diff <rev>`, within DIFF_LIMITS: the counts of each file are read first, and a diff
 * over the limits is read only for the files that fit; the rest are stubs. Null when git
 * failed (the caller tries the next base).
 */
const readLimitedDiff = async (
    sandbox: SandboxLike,
    rev: string | null
): Promise<string | null> => {
    const revArg = rev ? ` ${rev}` : ''
    const numstat = await run(sandbox, `git diff --numstat -z --no-renames${revArg}`)
    if (numstat === null) return null
    if (fitsLimits(toEntries(numstat, ''))) {
        const diff = await run(sandbox, `git diff${revArg}`)
        return diff === null ? null : capDiffText(diff)
    }

    // new, changed or deleted: read only for a diff over the limits
    const nameStatus = (await run(sandbox, `git diff --name-status -z --no-renames${revArg}`)) ?? ''
    const plan = planDiff(toEntries(numstat, nameStatus))
    const parts: string[] = []
    for (let i = 0; i < plan.full.length; i += PATHS_PER_CALL) {
        const paths = plan.full
            .slice(i, i + PATHS_PER_CALL)
            .map(shellQuote)
            .join(' ')
        const diff = await run(sandbox, `git diff --no-renames${revArg} -- ${paths}`)
        if (diff === null) return null
        parts.push(diff)
    }
    parts.push(...plan.stubs.map(fileStub), ...plan.folders.map(folderStub))
    return capDiffText(parts.join(''))
}
