/**
 * The words of a session report and the GitHub issue it can open (X2-A, X3-A). The issue
 * page opens filled in; the user reads it and posts it from their own account. It holds the
 * error's facts and the user's note only: never the chat, the repository, file names, the
 * session id or an email. Keys, emails, paths and links are cut out of every text first.
 */

export type ReportReason = 'wrong_result' | 'stuck' | 'error' | 'broke_code' | 'other'

/** the kinds of problem, in the order the dialog shows them */
export const REPORT_REASONS: ReadonlyArray<{ id: ReportReason; label: string }> = [
    { id: 'wrong_result', label: 'Wrong result' },
    { id: 'stuck', label: 'Stuck or slow' },
    { id: 'error', label: 'Error' },
    { id: 'broke_code', label: 'Broke my code' },
    { id: 'other', label: 'Other' },
]

export const reasonLabel = (reason: ReportReason): string =>
    REPORT_REASONS.find((item) => item.id === reason)?.label ?? 'Other'

/** the error card a report is sent from */
export interface ReportedError {
    code?: string
    /** the provider's id (anthropic) */
    provider?: string
    /** the provider as people know it (Anthropic) */
    providerName?: string
    /** the card's title */
    title: string
    /** the text the worker or the provider sent, as it came */
    text?: string
}

/** the repository of the session: its owner and name are cut out of the texts */
export interface ReportRepo {
    owner?: string | null
    name?: string | null
}

const REDACTED = '[redacted]'

// the most of a cleaned text a report keeps
export const REPORT_TEXT_MAX = 1500

// the issue page takes its words in the link; a longer link is refused by some browsers
export const ISSUE_URL_MAX = 7000

export const ISSUE_REPO_URL = 'https://github.com/phasehumans/december/issues/new'

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** "api.anthropic.com" for a link; a link that does not parse is cut out */
const hostOf = (link: string): string => {
    try {
        return new URL(link).host || REDACTED
    } catch {
        // not a link after all: cut it out rather than keep a path or a token
        return REDACTED
    }
}

// keys and tokens people paste or providers echo back
const KEY_PATTERNS: RegExp[] = [
    /\bsk-ant-[A-Za-z0-9_-]+/g,
    /\bsk-[A-Za-z0-9_-]{8,}/g,
    /\bgithub_pat_[A-Za-z0-9_]+/g,
    /\bgh[pousr]_[A-Za-z0-9]{8,}/g,
    /\bxox[a-z]-[A-Za-z0-9-]+/g,
    /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
]

// a long run of letters and digits with both in it looks like a secret (a key, a token, an id)
const LONG_RUN = /[A-Za-z0-9_-]{24,}/g
const looksSecret = (run: string) => /[A-Za-z]/.test(run) && /\d/.test(run)

// absolute paths name the user and their files
const UNIX_PATH =
    /(?<![\w.~/-])\/(?:home|Users|tmp|root|private|var|workspace|mnt|opt|srv|code)(?:\/[^\s'"`,;)\]}>]*)?/g
const WINDOWS_PATH = /\b[A-Za-z]:\\[^\s'"`,;)\]}>]*/g

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g
const LINK = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`<>)\]]+/gi

/**
 * The text with keys, tokens, emails, absolute paths, links (their host stays) and the
 * session's repository cut out, at most REPORT_TEXT_MAX characters.
 */
export const cleanReportText = (
    text: string,
    options: { repo?: ReportRepo | null; max?: number } = {}
): string => {
    const max = options.max ?? REPORT_TEXT_MAX
    let out = text.replace(/\r\n?/g, '\n').trim()

    // links first: their paths and query strings would read as paths and tokens
    out = out.replace(LINK, (link) => hostOf(link))
    out = out.replace(EMAIL, REDACTED)
    out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${REDACTED}`)
    for (const pattern of KEY_PATTERNS) out = out.replace(pattern, REDACTED)
    out = out.replace(UNIX_PATH, REDACTED)
    out = out.replace(WINDOWS_PATH, REDACTED)

    const owner = options.repo?.owner?.trim()
    const name = options.repo?.name?.trim()
    if (owner && name) {
        out = out.replace(new RegExp(escapeRegExp(`${owner}/${name}`), 'gi'), REDACTED)
    }
    for (const word of [owner, name]) {
        // a very short name ("a", "ui") would cut ordinary words
        if (!word || word.length < 3) continue
        out = out.replace(
            new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(word)}(?![A-Za-z0-9_-])`, 'gi'),
            REDACTED
        )
    }

    out = out.replace(LONG_RUN, (run) => (looksSecret(run) ? REDACTED : run))

    if (out.length > max) out = `${out.slice(0, Math.max(0, max - 1)).trimEnd()}…`
    return out
}

/** "2026-12-14 09:42 UTC" */
export const utcStamp = (date: Date): string =>
    `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`

/** the first words of a note, for a title */
const firstWords = (note: string, max = 60): string => {
    const line = note.replace(/\s+/g, ' ').trim()
    if (line.length <= max) return line
    const cut = line.slice(0, max)
    const space = cut.lastIndexOf(' ')
    return `${(space > 20 ? cut.slice(0, space) : cut).trimEnd()}…`
}

export interface IssueInput {
    error?: ReportedError | null
    reason?: ReportReason | null
    /** what the user typed; left out when empty */
    note?: string
    /** the provider and model of the session, when known */
    providerName?: string | null
    model?: string | null
    /** when it was sent */
    at: Date
    /** the build of the web app, when it has one */
    webVersion?: string | null
    repo?: ReportRepo | null
}

/** "Error: Rate limit reached (RATE_LIMITED)" or "Session report: Stuck or slow" */
export const issueTitle = (input: IssueInput, repo?: ReportRepo | null): string => {
    const { error, reason, note } = input
    if (error) {
        const title = cleanReportText(error.title, { repo, max: 120 })
        return error.code ? `Error: ${title} (${error.code})` : `Error: ${title}`
    }
    if (reason) return `Session report: ${reasonLabel(reason)}`
    const words = note?.trim() ? firstWords(cleanReportText(note, { repo, max: 200 })) : ''
    return words ? `Session report: ${words}` : 'Session report'
}

const cell = (value: string) => value.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()

/** the issue's markdown, with the error text and the note at most `textMax` long */
export const issueBody = (input: IssueInput, textMax = REPORT_TEXT_MAX): string => {
    const { error, reason, note, model, at, webVersion, repo } = input
    const provider = error?.providerName || input.providerName || null

    const what = error
        ? 'A run stopped with an error.'
        : reason
          ? `${reasonLabel(reason)}.`
          : 'Something went wrong in a session.'

    const rows: Array<[string, string]> = []
    if (error?.code) rows.push(['Code', error.code])
    if (error && reason && reason !== 'error') rows.push(['Kind', reasonLabel(reason)])
    if (provider) rows.push(['Provider', provider])
    if (model) rows.push(['Model', model])
    rows.push(['When', utcStamp(at)])
    if (webVersion) rows.push(['Web', webVersion])

    const parts = [
        `**What happened**\n${what}`,
        [
            '| | |',
            '| --- | --- |',
            ...rows.map(([key, value]) => `| ${key} | ${cell(value)} |`),
        ].join('\n'),
    ]

    // a fence in the text would end the code block early
    const errorText = error?.text
        ? cleanReportText(error.text, { repo, max: textMax }).replace(/```/g, "'''")
        : ''
    if (errorText && textMax > 0) parts.push(`**Error text**\n\`\`\`\n${errorText}\n\`\`\``)

    const noteText = note?.trim() ? cleanReportText(note, { repo, max: textMax }) : ''
    if (noteText && textMax > 0) parts.push(`**Note**\n${noteText}`)

    parts.push(
        error ? '_Sent from the December error card._' : '_Sent from the December report dialog._'
    )
    return parts.join('\n\n')
}

/**
 * The link of a new issue on the December repository with the title and text filled in.
 * The texts get shorter until the link fits in ISSUE_URL_MAX.
 */
export const issueUrl = (input: IssueInput): string => {
    const title = issueTitle(input, input.repo)
    let url = ''
    for (const textMax of [REPORT_TEXT_MAX, 800, 400, 150, 0]) {
        const body = issueBody(input, textMax)
        url = `${ISSUE_REPO_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`
        if (url.length <= ISSUE_URL_MAX) return url
    }
    return url
}
