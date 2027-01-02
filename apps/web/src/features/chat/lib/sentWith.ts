import type { Message } from '@/features/chat/types'
import type { PromptInputSubmitOptions } from '@/features/home/types'

/**
 * What went with a message of the user and is not in its text: the ids of the attached
 * sessions, the skills and plan first. "Try again" sends it again (#716). The server keeps
 * the sessions and skills as a `sent_with` block of the message; plan first is saved on the
 * session itself.
 */
export interface SentWith {
    sessions?: string[]
    skills?: string[]
    planFirst?: boolean
}

/** the parts of a message this tab sends now, for the chat */
export const sentParts = (
    options: Pick<PromptInputSubmitOptions, 'attachments' | 'runConfig'> | undefined
): Pick<Message, 'attachments' | 'review' | 'sentWith'> => {
    const { attachments, runConfig } = options ?? {}
    const sentWith: SentWith = {
        ...(runConfig?.sessionMentions?.length ? { sessions: runConfig.sessionMentions } : {}),
        ...(runConfig?.skills?.length ? { skills: runConfig.skills } : {}),
        ...(runConfig?.planFirst !== undefined ? { planFirst: runConfig.planFirst } : {}),
    }
    return {
        ...(attachments?.length
            ? { attachments: attachments.map(({ id, name }) => ({ id, name })) }
            : {}),
        ...(runConfig?.review ? { review: runConfig.review } : {}),
        ...(Object.keys(sentWith).length > 0 ? { sentWith } : {}),
    }
}

const texts = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** the `sent_with` block of a saved message */
export const sentWithOfBlocks = (blocks: unknown): SentWith | null => {
    if (!Array.isArray(blocks)) return null
    const block = blocks.find((item) => item?.type === 'sent_with')
    if (!block) return null
    return { sessions: texts(block.sessions), skills: texts(block.skills) }
}

/** the options that send a message again with all it had. the box picks the model and the key */
export const resendOptions = (message: Message): PromptInputSubmitOptions | undefined => {
    const { attachments = [], review, sentWith } = message
    const files = attachments.flatMap(({ id, name }) => (id ? [{ id, name }] : []))
    const runConfig = {
        ...(sentWith?.sessions?.length ? { sessionMentions: sentWith.sessions } : {}),
        ...(sentWith?.skills?.length ? { skills: sentWith.skills } : {}),
        ...(sentWith?.planFirst !== undefined ? { planFirst: sentWith.planFirst } : {}),
        ...(review ? { review } : {}),
    }
    const hasConfig = Object.keys(runConfig).length > 0
    if (files.length === 0 && !hasConfig) return undefined
    return {
        ...(files.length > 0 ? { attachments: files } : {}),
        ...(hasConfig ? { runConfig } : {}),
    }
}
