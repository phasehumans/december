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

/** the commits a shallow clone starts with */
export const SHALLOW_CLONE_DEPTH = 50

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
    /**
     * F3: only the newest commits of the branch, so a large repo is there in seconds. The
     * caller then runs completeHistory, which brings the rest in the background
     */
    shallow?: boolean
}): Promise<{ branch: string | null }> => {
    const { sandbox, cloneUrl, repoLabel, branch, envs, token, shallow = false } = data
    const branchFlag = branch ? ` -b ${sh(branch)}` : ''
    const depthFlag = shallow ? ` --depth ${SHALLOW_CLONE_DEPTH}` : ''
    const cmd = `git clone${depthFlag}${branchFlag} -- ${sh(cloneUrl)} ${WORKSPACE}`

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

/**
 * The rest of a shallow clone: every branch, every tag and the full history. A complete
 * repo (fewer commits than the depth) only gets its other branches.
 */
export const COMPLETE_HISTORY_COMMAND = [
    "git config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*'",
    'if [ "$(git rev-parse --is-shallow-repository)" = true ]; then U=--unshallow; else U=; fi',
    'git fetch --quiet --tags $U origin && { git remote set-head origin -a >/dev/null 2>&1 || true; }',
].join('\n')

const HISTORY_TRIES = 2

/**
 * F3: brings the history a shallow clone left out, while the agent already works. It never
 * throws: a repo that stays shallow still commits, pushes and shows its diff.
 */
export const completeHistory = async (data: {
    sandbox: SandboxLike
    envs: Record<string, string>
    token?: string | null
}): Promise<boolean> => {
    const { sandbox, envs, token } = data
    for (let attempt = 1; attempt <= HISTORY_TRIES; attempt++) {
        const result = await runGit(sandbox, COMPLETE_HISTORY_COMMAND, envs)
        if (result.ok) return true
        console.warn(
            `[REPO CLONE] the full history did not arrive (try ${attempt}/${HISTORY_TRIES}):`,
            scrubGitOutput(result.output, token).trim().slice(-300)
        )
    }
    return false
}

const UPDATED = 'REPO_UPDATED'
const LOCKFILES_CHANGED = 'REPO_LOCKFILES_CHANGED'

/** the setup script a repository can bring. bash runs it, so it needs no execute bit */
export const SETUP_SCRIPT = '.december/setup.sh'

/** the files that say how a repo is set up: a change means the install runs again */
const LOCKFILES = [
    '*package.json',
    '*bun.lock',
    '*bun.lockb',
    '*package-lock.json',
    '*pnpm-lock.yaml',
    '*yarn.lock',
    '*uv.lock',
    '*pyproject.toml',
    '*requirements*.txt',
    SETUP_SCRIPT,
]

/**
 * Brings a repo that is already in the computer (a snapshot, a warm start) to the newest
 * commit of the branch. Ignored files (node_modules) stay. `git fetch` runs with the user's
 * token of now, so a user who lost access never gets the old copy: the command fails.
 */
export const updateRepoCommand = (data: { cloneUrl: string; branch?: string | null }): string => {
    const { cloneUrl, branch } = data
    return [
        'set -e',
        `git remote set-url origin ${sh(cloneUrl)}`,
        branch
            ? `B=${sh(branch)}`
            : 'B=$(git ls-remote --symref origin HEAD | sed -n "s#^ref: refs/heads/\\(.*\\)\tHEAD#\\1#p")',
        '[ -n "$B" ]',
        'OLD=$(git rev-parse HEAD)',
        'git fetch --quiet --no-tags origin "+refs/heads/$B:refs/remotes/origin/$B"',
        // the kept copy is clean (repo-snapshot.ts): no -f and no `git clean`, which read every
        // file, and the disk of an image is slow the first time a file is read
        'if [ "$OLD" != "$(git rev-parse "refs/remotes/origin/$B")" ] || [ "$(git branch --show-current)" != "$B" ]; then git checkout -q -B "$B" "refs/remotes/origin/$B"; fi',
        `if ! git diff --quiet "$OLD" HEAD -- ${LOCKFILES.map(sh).join(' ')}; then echo ${LOCKFILES_CHANGED}; fi`,
        `echo "${UPDATED} $B"`,
    ].join('\n')
}

/** null when the copy could not be brought up to date: the caller clones from nothing */
export const updateRepo = async (data: {
    sandbox: SandboxLike
    cloneUrl: string
    branch?: string | null
    envs: Record<string, string>
    token?: string | null
}): Promise<{ branch: string; lockfilesChanged: boolean } | null> => {
    const { sandbox, cloneUrl, branch, envs, token } = data
    const result = await runGit(sandbox, updateRepoCommand({ cloneUrl, branch }), envs)
    const updated = result.output.match(new RegExp(`^${UPDATED} (\\S+)$`, 'm'))
    if (!result.ok || !updated) {
        console.warn(
            '[REPO CLONE] could not update the kept copy:',
            scrubGitOutput(result.output, token).trim().slice(-300)
        )
        return null
    }
    return { branch: updated[1]!, lockfilesChanged: result.output.includes(LOCKFILES_CHANGED) }
}

/** an empty /workspace, for a clone after a copy that could not be used */
export const emptyWorkspace = async (sandbox: SandboxLike): Promise<void> => {
    await runGit(sandbox, `find ${WORKSPACE} -mindepth 1 -delete`, {})
}
