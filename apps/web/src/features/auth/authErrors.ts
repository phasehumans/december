import { ApiError } from '@/shared/api/client'

// the red line under the sign-in forms. server messages are written for people and shown
// as they are; what the browser or a proxy says (a dropped connection, a crash page) is not.

export const NETWORK_ERROR = "Can't reach December. Check your connection and try again."
export const GENERIC_ERROR = 'Something went wrong. Try again.'
export const GOOGLE_FAILED = 'Google sign-in failed. Try again.'
export const GITHUB_FAILED = 'GitHub sign-in failed. Try again.'
export const ACCOUNT_EXISTS_WRONG_PASSWORD =
    'You already have an account, but this password is wrong.'
// what the server says for a wrong password at sign-in
const WRONG_PASSWORD = 'Wrong email or password.'
const RATE_LIMITED = 'Too many requests. Wait a moment and try again.'

// toApiError's fallback for a body with no message, and the server's 500 text
const isUnreadable = (message: string) =>
    !message ||
    /^request failed with status/i.test(message) ||
    /^internal server error$/i.test(message)

const fieldMessages = (details: unknown) => {
    if (!details || typeof details !== 'object') return []
    return Object.values(details as Record<string, unknown>).flatMap((value) =>
        Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []
    )
}

// sign up refuses an email that has an account with a 409
export const isAccountExistsError = (error: unknown) =>
    error instanceof ApiError && error.status === 409

export const getAuthErrorMessage = (error: unknown) => {
    if (error instanceof ApiError) {
        // a request the server's checks refused: each field says what is wrong
        const messages = fieldMessages(error.details)
        if (messages.length > 0) {
            return messages.join(' ')
        }
        if (error.status === 429) {
            return isUnreadable(error.message) ? RATE_LIMITED : error.message
        }
        return isUnreadable(error.message) ? GENERIC_ERROR : error.message
    }

    // fetch throws a TypeError when the request never got an answer
    if (error instanceof TypeError) {
        return NETWORK_ERROR
    }

    return GENERIC_ERROR
}

// the sign-in that a sign-up turned into (the email had an account) did not work
export const getExistingAccountErrorMessage = (error: unknown) => {
    const message = getAuthErrorMessage(error)
    return message === WRONG_PASSWORD ? ACCOUNT_EXISTS_WRONG_PASSWORD : message
}
