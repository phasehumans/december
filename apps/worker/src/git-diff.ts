import { isValidBranchName } from '@december/shared'

import { shellQuote } from './shell-quote'

/**
 * The diff of the changes tab (#654): the working tree against the merge base with the
 * branch the session started from, so the diff stays the same after December commits for
 * a pull request. Falls back to `git diff HEAD` when the base is not there.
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
// a fetch for the base is tried once per session and base, not on every tool call
const MAX_FETCH_MARKS = 1000
const triedBaseFetch = new Set<string>()
const triedDeepen = new Set<string>()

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

/** true the first time per key, so a missing remote is not asked again on every call */
const firstTry = (marks: Set<string>, key: string): boolean => {
    if (marks.has(key)) return false
    if (marks.size >= MAX_FETCH_MARKS) marks.clear()
    marks.add(key)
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

/**
 * The diff for the changes tab. `git add -N .` first, so new files show. Against the merge
 * base with origin/<base> when there is one, else `git diff HEAD`, else `git diff` (a repo
 * with no commit yet).
 */
export const readBranchDiff = async (data: {
    sandbox: SandboxLike
    sessionId: string
    baseBranch: string
}): Promise<string> => {
    const { sandbox, sessionId, baseBranch } = data
    // intent-to-add so untracked new files appear in git diff
    await run(sandbox, 'git add -N .')

    const mergeBase = await findMergeBase({ sandbox, sessionId, base: baseBranch })
    if (mergeBase) {
        const diff = await run(sandbox, `git diff ${mergeBase}`)
        if (diff !== null) return diff
    }
    const headDiff = await run(sandbox, 'git diff HEAD')
    if (headDiff !== null) return headDiff
    return (await run(sandbox, 'git diff')) ?? ''
}
