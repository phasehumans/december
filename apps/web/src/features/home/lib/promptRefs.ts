import { ApiError } from '@/shared/api/client'

/**
 * What the Home prompt text sets besides the prompt (S6): only clear forms. `@branch:x`
 * sets the branch, a full GitHub issue link sets the issue. "#12", "-b x" or "issue 4" in a
 * sentence set nothing.
 */

export interface PromptIssue {
    owner: string
    repo: string
    number: number
    url: string
}

export interface PromptRefs {
    branch?: string
    issue?: PromptIssue
}

const BRANCH = /(?:^|\s)@branch:([\w./-]+)/i
const ISSUE_LINK = /https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)\b/i
// gitlab.com/owner/name, with or without https:// and .git
const GITLAB_REPO = /(?:https?:\/\/)?(?:www\.)?gitlab\.com\/([\w.-]+)\/([\w.-]+)/i

export const parsePromptRefs = (text: string): PromptRefs => {
    const refs: PromptRefs = {}
    const branch = text.match(BRANCH)?.[1]?.replace(/[.,]+$/, '')
    if (branch) refs.branch = branch
    const issue = text.match(ISSUE_LINK)
    if (issue) {
        refs.issue = {
            owner: issue[1]!,
            repo: issue[2]!,
            number: parseInt(issue[3]!, 10),
            url: issue[0],
        }
    }
    return refs
}

/** "acme/api" for a gitlab.com repo link in the text (S7), else null */
export const gitlabRepoIn = (text: string): string | null => {
    const match = text.match(GITLAB_REPO)
    if (!match) return null
    return `${match[1]}/${match[2]!.replace(/\.git$/, '')}`
}

export type RepoRefusalCode = 'repo_not_visible' | 'branch_not_found'

/** POST /session refused the repo or the branch (S2): the code and the server's sentence */
export const repoRefusalOf = (
    error: unknown
): { code: RepoRefusalCode; message: string } | null => {
    if (!(error instanceof ApiError)) return null
    const details = error.details as { code?: unknown } | null | undefined
    const code = details && typeof details === 'object' ? details.code : undefined
    if (code !== 'repo_not_visible' && code !== 'branch_not_found') return null
    return { code, message: error.message }
}

/**
 * The Home prompt box keeps its chips (repository, branch, issue, files) and the text in one
 * row. A text field cannot flow under the chips, so a long prompt wrapped in the narrow width
 * that the chips left. When the text needs a second line, it moves to a row of its own below
 * the chips and uses the full width. It stays there until the box is empty, so that it does
 * not jump back and forth while the user types.
 */

interface NextTextBelow {
    /** where the text is now */
    below: boolean
    hasChips: boolean
    input: string
    /** true when the text does not fit in one line beside the chips */
    wraps: () => boolean
}

export const nextTextBelow = (data: NextTextBelow): boolean => {
    const { below, hasChips, input, wraps } = data
    if (!hasChips || input === '') return false
    if (below) return true
    return wraps()
}

/** true when the text has a line break or is wider than the field */
export const textWraps = (field: HTMLTextAreaElement, text: string): boolean => {
    if (text.includes('\n')) return true
    const context = document.createElement('canvas').getContext?.('2d')
    // no canvas (a test DOM): the text stays where it is
    if (!context) return false
    context.font = getComputedStyle(field).font
    return context.measureText(text).width > field.clientWidth
}
