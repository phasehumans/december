/**
 * The sessions and secrets attached to a prompt. In the box they are chips, like a repository.
 * In the sent message they are lines of their own after the text and an empty line:
 *
 *     do the same for sign up
 *
 *     @session:Fix login redirect loop
 *     @secret:STRIPE_KEY
 *
 * So the agent, the terminal and an older page still read them, and the chat shows them as
 * chips again after a reload. The ids of the sessions go beside the text (sessionMentions).
 */
export interface PromptMentions {
    sessions: string[]
    secrets: string[]
}

/** the chips of a prompt box. the server reads the sessions by their ids, for the agent */
export interface BoxMentions {
    sessions: Array<{ id: string; label: string }>
    secrets: string[]
}

export const NO_MENTIONS: BoxMentions = { sessions: [], secrets: [] }

export const hasMentions = ({ sessions, secrets }: BoxMentions): boolean =>
    sessions.length + secrets.length > 0

const MENTION_LINE = /^@(?:session:(\S.*)|secret:(\S+))$/

export const withMentions = (text: string, { sessions, secrets }: PromptMentions): string => {
    const lines = [
        ...sessions.map((title) => `@session:${title}`),
        ...secrets.map((name) => `@secret:${name}`),
    ]
    if (lines.length === 0) return text
    return [...(text.trim() ? [text.trimEnd(), ''] : []), ...lines].join('\n')
}

/**
 * The text a person wrote, and what was attached. A mention inside the text stays text. So does
 * a prompt of mention lines only: an old message can look the same ("@session:login fix do it").
 * `fromBox` says that the chips wrote these lines.
 */
export const splitMentions = (
    content: string,
    { fromBox = false }: { fromBox?: boolean } = {}
): PromptMentions & { text: string } => {
    const lines = content.trimEnd().split('\n')
    const sessions: string[] = []
    const secrets: string[] = []
    let end = lines.length
    while (end > 0) {
        const match = MENTION_LINE.exec(lines[end - 1]!)
        if (!match) break
        if (match[1]) sessions.unshift(match[1])
        else secrets.unshift(match[2]!)
        end -= 1
    }
    const text = lines.slice(0, end).join('\n').trimEnd()
    const isBlock = text ? !lines[end - 1]!.trim() : fromBox
    if (end === lines.length || !isBlock) return { text: content, sessions: [], secrets: [] }
    return { text, sessions, secrets }
}
