/**
 * The pull request entry of the store (`pullRequest`): a pull request with its number, or
 * what the worker sent when a run pushed the branch and opened none (`state: 'branch'`).
 */

/** the branch a run pushed when the session has no pull request yet; null otherwise */
export const pushedBranchOf = (pullRequest: any | null | undefined): string | null =>
    pullRequest &&
    !pullRequest.prNumber &&
    pullRequest.state === 'branch' &&
    typeof pullRequest.headRef === 'string' &&
    pullRequest.headRef
        ? pullRequest.headRef
        : null

/** the store entry for a read of the server: the pull request, or the pushed branch */
export const toStoredPullRequest = (res: {
    pullRequest: any | null
    pushedBranch?: string | null
}): any | null =>
    res.pullRequest ??
    (res.pushedBranch ? { state: 'branch', headRef: res.pushedBranch, title: '' } : null)
