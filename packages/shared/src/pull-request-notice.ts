/**
 * G1-A, G2-C (chat sync review J2pTME27uV1bPqFvB3KdBc): what the open_pull_request tool says
 * when it cannot open a pull request. The chat reads the same words from the saved tool step
 * and shows a card in their place, live and after a reload.
 */

export const OPEN_PULL_REQUEST_TOOL = 'open_pull_request'

export type GitHostName = 'GitHub' | 'GitLab'

export type PullRequestNotice = { kind: 'no_repo' } | { kind: 'no_access'; host: GitHostName }

const NO_REPO_START = 'No repo:'
const NO_ACCESS_START = 'Not connected to '

export const NO_REPO_PR_RESULT = `${NO_REPO_START} this session has no GitHub or GitLab repository, so December cannot open a pull request. The user sees a card in the chat that says so, with a way to start a session on a repository. Tell them in one short line; do not explain more.`

export const noAccessPrResult = (host: GitHostName) =>
    `${NO_ACCESS_START}${host}: December cannot push to this repository yet. The user sees a "Connect ${host}" card in the chat. If they connect before this run ends, December opens the pull request when it ends; after that, the card opens it. Tell them in one short line, and do not try to push or open a pull request yourself.`

/**
 * The words a tool answered with (`result.result`) when they are short: a step keeps them as
 * its output when nothing else filled it, so a plan the tool refused and the pull request
 * notices show live and after a reload. Long answers (a whole file) are not kept
 */
export const SHORT_RESULT_MAX = 2000

export const shortResultText = (result: unknown): string | undefined => {
    const text = (result as { result?: unknown } | null)?.result
    return typeof text === 'string' && text.length <= SHORT_RESULT_MAX ? text : undefined
}

/** the notice a step of the open_pull_request tool holds, or null for any other step */
export const pullRequestNoticeOf = (
    toolName: unknown,
    output: unknown
): PullRequestNotice | null => {
    if (toolName !== OPEN_PULL_REQUEST_TOOL || typeof output !== 'string') return null
    const text = output.trim()
    if (text.startsWith(NO_REPO_START)) return { kind: 'no_repo' }
    if (text.startsWith(NO_ACCESS_START)) {
        return {
            kind: 'no_access',
            host: text.startsWith(`${NO_ACCESS_START}GitLab`) ? 'GitLab' : 'GitHub',
        }
    }
    return null
}
