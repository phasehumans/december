import { shellQuote as sh } from './shell-quote'

/**
 * The clone of a session's repo into a new sandbox (S3). A clone that fails stops the run
 * with a card that says why: the agent never starts in an empty folder. Nothing here reads
 * the database.
 */

type SandboxLike = {
    commands: {
        run: (
            cmd: string,
            opts?: { cwd?: string; timeoutMs?: number; envs?: Record<string, string> }
        ) => Promise<{ exitCode?: number; stdout?: string; stderr?: string }>
    }
}

const WORKSPACE = '/workspace'
const CLONE_TIMEOUT_MS = 600_000

export const REPO_CLONE_FAILED = 'REPO_CLONE_FAILED'

/** a clone that failed; `message` is the two sentences of the card */
export class RepoCloneError extends Error {
    code = REPO_CLONE_FAILED

    constructor(message: string) {
        super(message)
        this.name = 'RepoCloneError'
    }
}

/** removes every token from git output: the user:token@ part of urls and the token itself */
export const scrubGitOutput = (text: string, token?: string | null): string => {
    let out = text.replace(/\/\/[^/\s@]+@/g, '//')
    if (token) out = out.split(token).join('***')
    return out
}

const NETWORK =
    /could not resolve host|timed out|early eof|rpc failed|connection (reset|refused)|unexpected disconnect/i
const NOT_VISIBLE =
    /repository not found|authentication failed|could not read username|terminal prompts disabled|returned error: 40[34]|permission denied|access denied/i

/** the reason a clone failed, as the second sentence of the card */
export const cloneFailureReason = (data: { output: string; branch?: string | null }): string => {
    const { output, branch } = data
    if (branch && /remote branch .* not found/i.test(output)) {
        return `Branch "${branch}" does not exist.`
    }
    if (NOT_VISIBLE.test(output)) return "December can't see this repository."
    const last = output
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .pop()
    if (!last) return 'Git gave no reason.'
    const line = last.replace(/^fatal:\s*/i, '')
    const sentence = line.charAt(0).toUpperCase() + line.slice(1)
    return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`
}

/** a clone failure that is worth one more try */
export const isNetworkFailure = (output: string): boolean => NETWORK.test(output)

/** the text of a git command: its output, or the output the e2b sdk puts on the error */
const runGit = async (
    sandbox: SandboxLike,
    cmd: string,
    envs: Record<string, string>
): Promise<{ ok: boolean; output: string }> => {
    try {
        const res = await sandbox.commands.run(cmd, {
            cwd: WORKSPACE,
            timeoutMs: CLONE_TIMEOUT_MS,
            envs,
        })
        const output = `${res?.stderr ?? ''}\n${res?.stdout ?? ''}`
        return { ok: !res?.exitCode, output }
    } catch (error: any) {
        // the e2b sdk throws on an exit code other than 0, with the output on the error
        const output = `${error?.stderr ?? error?.result?.stderr ?? ''}\n${error?.message ?? ''}`
        return { ok: false, output }
    }
}

/**
 * Clones the repo into /workspace on `branch` (the repo's default branch when not given)
 * and gives back the branch it is on. `cloneUrl` holds no token: the token goes in `envs`
 * (gitAuthEnv). A GitHub App run still passes a url with its token, which it removes later.
 * Throws RepoCloneError with the card's words.
 */
export const cloneRepo = async (data: {
    sandbox: SandboxLike
    cloneUrl: string
    /** owner/name, for the card */
    repoLabel: string
    branch?: string | null
    envs: Record<string, string>
    /** removed from any text that reaches the card */
    token?: string | null
}): Promise<{ branch: string | null }> => {
    const { sandbox, cloneUrl, repoLabel, branch, envs, token } = data
    const branchFlag = branch ? ` -b ${sh(branch)}` : ''
    const cmd = `git clone${branchFlag} -- ${sh(cloneUrl)} ${WORKSPACE}`

    let result = await runGit(sandbox, cmd, envs)
    if (!result.ok && isNetworkFailure(result.output)) {
        // a half-done clone leaves files behind: start again from an empty folder
        await runGit(sandbox, `find ${WORKSPACE} -mindepth 1 -delete`, envs)
        result = await runGit(sandbox, cmd, envs)
    }
    if (!result.ok) {
        const reason = cloneFailureReason({ output: scrubGitOutput(result.output, token), branch })
        throw new RepoCloneError(`Could not clone ${repoLabel}. ${reason}`)
    }

    // the branch the clone is on: the default branch when none was asked for
    const head = await runGit(sandbox, 'git symbolic-ref --short HEAD', envs)
    const onBranch = head.ok ? head.output.trim().split('\n').pop()?.trim() || null : null
    return { branch: onBranch || branch || null }
}
