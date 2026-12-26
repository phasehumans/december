import { ApiError } from '@/shared/api/client'

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/**
 * what the browser or the client says when a request got no answer, or an answer with no
 * message: "Failed to fetch" (Chrome), "Load failed" (Safari), "Request failed with status 500"
 */
const NO_ANSWER =
    /^(failed to fetch|load failed|networkerror when attempting to fetch|network request failed|the network connection was lost|request failed with status \d+)/i

/**
 * What a failed request says, as a sentence: the first field error, or the message of the
 * server. A failure with no answer from the server gives the fallback.
 */
export const apiErrorMessage = (error: unknown, fallback: string): string => {
    if (!(error instanceof ApiError)) return fallback
    if (error.details && typeof error.details === 'object') {
        const fieldError = Object.values(error.details as Record<string, unknown>)
            .flat()
            .find((message): message is string => typeof message === 'string' && message !== '')
        if (fieldError) return sentence(fieldError)
    }
    if (
        error.message &&
        error.message.toLowerCase() !== 'validation failed' &&
        !NO_ANSWER.test(error.message)
    ) {
        return sentence(error.message)
    }
    return fallback
}

/**
 * The words for a failed action (T14): the words of the error as they are (of the server or
 * of the app itself), or the fallback. A request that got no answer ("Failed to fetch",
 * "Request failed with status 500") gives the fallback too: the words of the browser are
 * not for a person.
 */
export const errorText = (error: unknown, fallback: string): string =>
    error instanceof Error && error.message && !NO_ANSWER.test(error.message)
        ? error.message
        : fallback
