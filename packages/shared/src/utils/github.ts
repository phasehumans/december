export interface BotMentionResult {
    isMentioned: boolean
    instruction: string
}

export interface CommentReactionParams {
    token: string
    owner: string
    repo: string
    commentId: number | string
    reaction?: string
}

export interface IssueReactionParams {
    token: string
    owner: string
    repo: string
    issueNumber: number | string
    reaction?: string
}

export interface IssueCommentParams {
    token: string
    owner: string
    repo: string
    issueNumber: number | string
    body: string
}

export interface PullRequestParams {
    token: string
    owner: string
    repo: string
    title: string
    head: string
    base: string
    body: string
    draft?: boolean
}

// what a comment asks December to do: review a pull request, any other task, or nothing
// (a comment that only thanks December)
export type BotCommandIntent = 'review' | 'task' | 'thanks'

export interface BotCommand {
    isMentioned: boolean
    intent: BotCommandIntent
    instruction: string
}

export interface ReviewLineComment {
    path: string
    line: number
    body: string
}

export interface PullRequestReviewParams {
    token: string
    owner: string
    repo: string
    pullNumber: number
    body: string
    commitId?: string
    comments?: ReviewLineComment[]
}

export interface GetPullRequestParams {
    token: string
    owner: string
    repo: string
    pullNumber: number
}

// the parts of a pull request December needs to start a run on it
export interface PullRequestInfo {
    number: number
    title: string
    body: string
    draft: boolean
    authorLogin: string
    headRef: string
    headSha: string
    headRepoFullName: string
    baseRef: string
}

export interface InstallationTokenParams {
    appId: string
    privateKey: string
    installationId: string
    /** limits the token to these repositories (names, no owner); all of the install when left out */
    repositories?: string[]
}

const AUTHORIZED_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])

// the handle: @trydecember or @trydecember[bot], followed by a space, punctuation or the end.
// Only @trydecember: the @december handle belongs to an unrelated GitHub user
const MENTION = /@trydecember(?:\[bot\])?(?=[\s:;,.!?)]|$)/i
const MENTIONS = /@trydecember(?:\[bot\])?(?=[\s:;,.!?)]|$)/gi
// the handle with the colon and spaces after it, taken out of an instruction
const MENTIONS_WITH_SPACE = /@trydecember(?:\[bot\])?(?=[\s:;,.!?)]|$)[:;,]?[ \t]*/gi

/**
 * The words a person wrote themselves: no quoted lines ("> ..." from "Quote reply"), no
 * code blocks or code spans and no html comments. A handle in those is not a request.
 */
export function withoutQuotesAndCode(commentBody: string): string {
    return (commentBody || '')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, ' ')
        .replace(/`[^`\n]*`/g, ' ')
        .split('\n')
        .filter((line) => !/^\s*>/.test(line))
        .join('\n')
}

// words that only thank or praise: "thanks @trydecember" starts no run
const THANKS_WORDS = new Set([
    'thanks',
    'thank',
    'thx',
    'ty',
    'tysm',
    'cheers',
    'nice',
    'great',
    'awesome',
    'lgtm',
    'perfect',
    'cool',
    'good',
    'done',
    'love',
    'amazing',
    'excellent',
    'brilliant',
])
const FILLER_WORDS = new Set([
    'you',
    'u',
    'so',
    'much',
    'a',
    'lot',
    'again',
    'very',
    'job',
    'work',
    'well',
    'it',
    'this',
    'that',
    'man',
    'buddy',
    'bot',
])

/** true when the text only thanks or praises, or is only emoji */
export function isOnlyThanks(text: string): boolean {
    const trimmed = (text || '').trim()
    // a question asks for something ("done?")
    if (!trimmed || trimmed.includes('?')) return false
    const words = trimmed
        .toLowerCase()
        .replace(/[^a-z\s]/g, ' ')
        .split(/\s+/)
        .filter(Boolean)
    if (words.length === 0) return /\p{Extended_Pictographic}/u.test(trimmed)
    return (
        words.some((word) => THANKS_WORDS.has(word)) &&
        words.every((word) => THANKS_WORDS.has(word) || FILLER_WORDS.has(word))
    )
}

/**
 * Whether a comment asks December for something. The handle counts only in the person's
 * own words (not in quotes or code). The instruction is the whole comment without the
 * handle, quotes included, since a quote is often what the request is about. Empty when
 * the comment is only the handle.
 */
export function extractBotMention(commentBody: string): BotMentionResult {
    if (!commentBody || !MENTION.test(withoutQuotesAndCode(commentBody))) {
        return { isMentioned: false, instruction: '' }
    }
    return {
        isMentioned: true,
        instruction: commentBody.replace(MENTIONS_WITH_SPACE, '').trim(),
    }
}

/**
 * What a comment asks. The first word after the handle decides: "review" reviews. A comment
 * that only thanks is "thanks". Anything else is a task.
 */
export function parseBotCommand(commentBody: string): BotCommand {
    const { isMentioned, instruction } = extractBotMention(commentBody)
    if (!isMentioned) {
        return { isMentioned: false, intent: 'task', instruction: '' }
    }

    const ownWords = withoutQuotesAndCode(commentBody)
        .replace(MENTIONS, '')
        .replace(/^[\s:;,.!?]+/, '')
        .trim()
    if (/^review\b/i.test(ownWords)) {
        return {
            isMentioned: true,
            intent: 'review',
            instruction: instruction
                .replace(/^[\s:;,.!?]+/, '')
                .replace(/^review\b[\s:;,.]*/i, '')
                .trim(),
        }
    }
    if (isOnlyThanks(ownWords)) {
        return { isMentioned: true, intent: 'thanks', instruction: '' }
    }

    return {
        isMentioned: true,
        intent: 'task',
        instruction: instruction.replace(/^[\s:;,.!?]+/, ''),
    }
}

export function isAuthorizedGithubSender(authorAssociation?: string | null): boolean {
    if (!authorAssociation) {
        return false
    }
    return AUTHORIZED_ASSOCIATIONS.has(authorAssociation.trim().toUpperCase())
}

export async function createCommentReaction(params: CommentReactionParams): Promise<any> {
    const { token, owner, repo, commentId, reaction = 'eyes' } = params

    const response = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/issues/comments/${commentId}/reactions`,
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: 'application/vnd.github+json',
                'X-GitHub-Api-Version': '2022-11-28',
                'User-Agent': 'December-App',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ content: reaction }),
        }
    )

    if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Failed to create comment reaction (${response.status}): ${errorText}`)
    }

    return response.json()
}

export async function createIssueReaction(params: IssueReactionParams): Promise<any> {
    const { token, owner, repo, issueNumber, reaction = 'eyes' } = params

    const response = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/issues/${issueNumber}/reactions`,
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: 'application/vnd.github+json',
                'X-GitHub-Api-Version': '2022-11-28',
                'User-Agent': 'December-App',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ content: reaction }),
        }
    )

    if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Failed to create issue reaction (${response.status}): ${errorText}`)
    }

    return response.json()
}

export async function createIssueComment(params: IssueCommentParams): Promise<any> {
    const { token, owner, repo, issueNumber, body } = params

    const response = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/issues/${issueNumber}/comments`,
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: 'application/vnd.github+json',
                'X-GitHub-Api-Version': '2022-11-28',
                'User-Agent': 'December-App',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ body }),
        }
    )

    if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Failed to create issue comment (${response.status}): ${errorText}`)
    }

    return response.json()
}

export async function createPullRequest(params: PullRequestParams): Promise<any> {
    const { token, owner, repo, title, head, base, body, draft } = params

    const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/pulls`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'December-App',
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title, head, base, body, ...(draft ? { draft: true } : {}) }),
    })

    if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Failed to create pull request (${response.status}): ${errorText}`)
    }

    return response.json()
}

const githubHeaders = (token: string) => ({
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'December-App',
    'Content-Type': 'application/json',
})

export async function getPullRequest(params: GetPullRequestParams): Promise<PullRequestInfo> {
    const { token, owner, repo, pullNumber } = params

    const response = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/pulls/${pullNumber}`,
        {
            headers: githubHeaders(token),
        }
    )

    if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Failed to read pull request (${response.status}): ${errorText}`)
    }

    const pr = (await response.json()) as any
    return {
        number: pr.number,
        title: pr.title || '',
        body: pr.body || '',
        draft: Boolean(pr.draft),
        authorLogin: pr.user?.login || '',
        headRef: pr.head?.ref || '',
        headSha: pr.head?.sha || '',
        headRepoFullName: pr.head?.repo?.full_name || '',
        baseRef: pr.base?.ref || 'main',
    }
}

/**
 * A person's access to a repository: admin, maintain, write, triage, read or none. Null when
 * GitHub does not say. A webhook's author_association can say CONTRIBUTOR or NONE for a
 * member whose membership of the organisation is private, so this is the check behind it.
 */
export async function getRepoPermission(params: {
    token: string
    owner: string
    repo: string
    username: string
}): Promise<string | null> {
    const { token, owner, repo, username } = params
    const response = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/collaborators/${encodeURIComponent(username)}/permission`,
        { headers: githubHeaders(token) }
    )
    if (!response.ok) return null
    const json = (await response.json()) as { permission?: string; role_name?: string }
    return json.role_name || json.permission || null
}

/** true for a role that can push to the repository */
export const canPushWithRole = (role: string | null | undefined): boolean =>
    ['admin', 'maintain', 'write'].includes((role || '').toLowerCase())

export interface ReviewCommentInfo {
    id: number
    body: string
    path: string
    line: number | null
}

/** the line comments of one pull request review */
export async function listReviewComments(params: {
    token: string
    owner: string
    repo: string
    pullNumber: number
    reviewId: number
}): Promise<ReviewCommentInfo[]> {
    const { token, owner, repo, pullNumber, reviewId } = params
    const response = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/pulls/${pullNumber}/reviews/${reviewId}/comments?per_page=100`,
        { headers: githubHeaders(token) }
    )
    if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Failed to read the review comments (${response.status}): ${errorText}`)
    }
    const json = (await response.json()) as any[]
    return (Array.isArray(json) ? json : []).map((c) => ({
        id: c.id,
        body: c.body || '',
        path: c.path || '',
        line: c.line ?? c.original_line ?? null,
    }))
}

/**
 * Posts one review that only comments: it never approves and never requests changes, so it
 * cannot block a merge. GitHub refuses the whole review when one comment points at a line
 * outside the diff, so on a 422 the comments move into the review body and it is sent again.
 */
export async function createPullRequestReview(params: PullRequestReviewParams): Promise<any> {
    const { token, owner, repo, pullNumber, body, commitId, comments = [] } = params
    const url = `https://api.github.com/repos/${owner}/${repo}/pulls/${pullNumber}/reviews`

    const send = (payload: Record<string, unknown>) =>
        fetch(url, {
            method: 'POST',
            headers: githubHeaders(token),
            body: JSON.stringify({
                event: 'COMMENT',
                ...(commitId ? { commit_id: commitId } : {}),
                ...payload,
            }),
        })

    const lineComments = comments.map((c) => ({
        path: c.path,
        line: c.line,
        side: 'RIGHT',
        body: c.body,
    }))

    let response = await send({ body, comments: lineComments })
    if (response.status === 422 && lineComments.length > 0) {
        const inBody = comments.map((c) => `**${c.path}:${c.line}**\n${c.body}`).join('\n\n')
        response = await send({ body: `${body}\n\n${inBody}` })
    }

    if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Failed to create pull request review (${response.status}): ${errorText}`)
    }

    return response.json()
}

export interface FailedCheckRun {
    name: string
    conclusion: string
    summary: string
}

// the checks that failed on one commit, with a short summary of each (for the fix prompt)
export async function listFailedCheckRuns(params: {
    token: string
    owner: string
    repo: string
    sha: string
}): Promise<FailedCheckRun[]> {
    const { token, owner, repo, sha } = params

    const response = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=50`,
        { headers: githubHeaders(token) }
    )

    if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`Failed to list check runs (${response.status}): ${errorText}`)
    }

    const json = (await response.json()) as { check_runs?: any[] }
    return (json.check_runs || [])
        .filter((run) => ['failure', 'timed_out', 'cancelled'].includes(run?.conclusion))
        .map((run) => ({
            name: String(run.name || 'check'),
            conclusion: String(run.conclusion),
            summary: String(run.output?.title || run.output?.summary || '').slice(0, 500),
        }))
}

// a reaction on a comment on a line of a pull request (a different api from issue comments)
export async function createReviewCommentReaction(params: CommentReactionParams): Promise<any> {
    const { token, owner, repo, commentId, reaction = 'eyes' } = params

    const response = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/pulls/comments/${commentId}/reactions`,
        {
            method: 'POST',
            headers: githubHeaders(token),
            body: JSON.stringify({ content: reaction }),
        }
    )

    if (!response.ok) {
        const errorText = await response.text()
        throw new Error(
            `Failed to create review comment reaction (${response.status}): ${errorText}`
        )
    }

    return response.json()
}
