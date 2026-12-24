import { PROVIDER_BILLING_LINKS } from './usage-rates'

import type { ModelState } from './model-record'

/**
 * One failed model call, as every surface reads it: the terminal, the cloud error card and
 * the add-key form. The model clients fill it from the provider's answer (readFailure in
 * @december/providers). describeFailure, below, is the only place that writes the words a
 * user reads about it.
 */

export type FailureKind =
    /** the model is off for the plan or the account: listed, but the provider does not run it */
    | 'off_plan'
    /** the provider says the model cannot call tools */
    | 'no_tools'
    /** the provider stopped serving the model */
    | 'retired'
    /** the provider does not know the model id */
    | 'model_not_found'
    /** the model is not one that chats: it needs another api path */
    | 'not_chat'
    /** the account, the plan or December credits have nothing left to pay with */
    | 'no_balance'
    /** a 404 that names no model, on a base URL the user set */
    | 'wrong_address'
    | 'bad_key'
    | 'forbidden'
    | 'rate_limit'
    | 'busy'
    | 'timeout'
    /** the request is longer than the model takes */
    | 'too_long'
    | 'bad_request'
    /** the provider could not be reached */
    | 'network'
    | 'unknown'

/** what pays for the call: the user's own key, a plan they signed in to, or December credits */
export type FailureSource = 'key' | 'plan' | 'credits'

export interface FailureRecord {
    kind: FailureKind
    /** the provider's id, as the run used it */
    provider: string
    /** the provider as people know it ("GitHub Copilot") */
    providerName: string
    /** the model id that was sent */
    model?: string
    /** the model as the menu names it ("Claude Opus 5.5") */
    modelName?: string
    status?: number
    /** the provider's own code or type */
    code?: string
    /** what the provider said, in its own words */
    said: string
    /** the same request can work on a later try */
    retryable: boolean
    source?: FailureSource
    /** a network failure with no internet at all, not only this provider */
    offline?: boolean
    /** the model to go to next, when there is one (a retired or unknown model) */
    fallback?: { model: string; name: string }
}

/** the words of a failure. The provider's own sentence is always kept, under the title */
export interface FailureText {
    title: string
    /** what the provider said */
    said?: string
    /** the one next step */
    action?: string
}

/** where the text shows: the terminal names its commands, the web app names its controls */
export type FailureSurface = 'terminal' | 'web'

const MODEL_KINDS: readonly FailureKind[] = [
    'off_plan',
    'no_tools',
    'retired',
    'model_not_found',
    'not_chat',
]

/** a failure about the model itself: another model of the same key or plan can work */
export const isModelFailure = (kind: FailureKind): boolean => MODEL_KINDS.includes(kind)

/** kinds where the same request can work on a later try */
export const isRetryableFailure = (kind: FailureKind): boolean =>
    kind === 'rate_limit' || kind === 'busy' || kind === 'timeout' || kind === 'network'

/**
 * What a failure says about the model's row in the menu: the row goes grey with this
 * reason. Not-found is kept as "not available": the provider's list had the id.
 */
export const failureModelState = (kind: FailureKind): ModelState | undefined => {
    switch (kind) {
        case 'off_plan':
            return 'off_plan'
        case 'no_tools':
            return 'no_tools'
        case 'retired':
            return 'retired'
        case 'model_not_found':
        case 'not_chat':
            return 'unavailable'
        default:
            return undefined
    }
}

/**
 * The code an AgentError event carries for a failure. The web error card and the terminal
 * choose their buttons and keys from it.
 */
export const failureCode = (kind: FailureKind): string | undefined => {
    switch (kind) {
        case 'off_plan':
        case 'no_tools':
        case 'retired':
        case 'model_not_found':
        case 'not_chat':
            return 'MODEL_UNAVAILABLE'
        case 'no_balance':
            return 'NO_CREDITS'
        case 'wrong_address':
            return 'ENDPOINT_NOT_FOUND'
        case 'bad_key':
            return 'BAD_KEY'
        case 'forbidden':
            return 'FORBIDDEN'
        case 'rate_limit':
            return 'RATE_LIMITED'
        case 'busy':
            return 'OVERLOADED'
        case 'timeout':
            return 'TIMEOUT'
        case 'too_long':
            return 'CONTEXT_TOO_LONG'
        case 'bad_request':
            return 'BAD_REQUEST'
        case 'network':
            return 'NETWORK'
        default:
            return undefined
    }
}

const DECEMBER_BILLING_URL = 'https://app.trydecember.com/settings/billing'

/** the provider's sentence on one line, without a status number in front of it */
const tidySaid = (said: string): string =>
    said
        .replace(/^\s*\d{3}\s+(?=\S)/, '')
        .replace(/\s+/g, ' ')
        .trim()

/**
 * The words for a failure: a title that says what happened, the provider's own sentence,
 * and one next step. This is the only function that writes these words. The terminal adds
 * its key line (Enter to switch) and the web card its buttons: they add no sentence.
 */
export const describeFailure = (
    failure: FailureRecord,
    surface: FailureSurface = 'terminal'
): FailureText => {
    const terminal = surface === 'terminal'
    const model = failure.modelName || failure.model || 'This model'
    const name = failure.providerName || 'The provider'
    const said = tidySaid(failure.said || '') || undefined
    const pick = terminal ? 'Pick another model with /model.' : 'Pick another model.'
    const orPick = terminal ? 'or pick another model with /model.' : 'or pick another model.'
    const orSource = terminal
        ? 'or change the model source with /switch.'
        : 'or change the model source.'
    const next = failure.fallback?.name
    const text = (title: string, action?: string): FailureText => ({
        title,
        ...(said ? { said } : {}),
        ...(action ? { action } : {}),
    })

    switch (failure.kind) {
        case 'off_plan':
            if (failure.source === 'plan') {
                return failure.provider === 'copilot' || failure.provider === 'github'
                    ? text(
                          `${model} is turned off for your ${name} plan.`,
                          `Turn it on in your GitHub Copilot settings, ${orPick}`
                      )
                    : text(`${model} is not part of your ${name} plan.`, pick)
            }
            return text(`${name} lists ${model} but does not run it for your account.`, pick)
        case 'no_tools':
            return text(`${model} cannot use tools, and December needs tools.`, pick)
        case 'retired':
            return text(`${name} retired ${model}.`, next ? `Switch to ${next}, ${orPick}` : pick)
        case 'model_not_found':
            return text(
                `${name} did not find the model ${model}.`,
                next ? `Switch to ${next}, ${orPick}` : pick
            )
        case 'not_chat':
            return text(`${model} is not a chat model.`, pick)
        case 'no_balance': {
            if (failure.source === 'credits') {
                return text(
                    'You are out of December credits.',
                    terminal
                        ? `Add credits at ${DECEMBER_BILLING_URL}, or use your own key with /login.`
                        : 'Add credits, or use your own key.'
                )
            }
            if (failure.source === 'plan') {
                return text(
                    `Your ${name} plan has no usage left.`,
                    `Wait for the limit to reset, ${orSource}`
                )
            }
            const link = PROVIDER_BILLING_LINKS[failure.provider]
            return text(
                `Your ${name} account has no balance.`,
                `Add credits at ${link || name}, ${orSource}`
            )
        }
        case 'wrong_address':
            return text(
                `${name} returned 404 for the request address.`,
                `Check the base URL for ${name}.`
            )
        case 'bad_key':
            if (failure.source === 'credits') {
                return text(
                    'Your December sign-in ended.',
                    terminal ? 'Sign in again with /login.' : 'Sign in again.'
                )
            }
            if (failure.source === 'plan') {
                return text(
                    `${name} did not accept your sign-in.`,
                    terminal ? `Sign in to ${name} again with /login.` : `Sign in to ${name} again.`
                )
            }
            return text(
                `${name} rejected the API key.`,
                terminal ? `Enter a new ${name} key with /login.` : `Replace your ${name} key.`
            )
        case 'forbidden':
            return text(
                `${name} accepted the key but refused the request.`,
                `Check billing, region and key permissions in your ${name} account.`
            )
        case 'rate_limit':
            return text(`${name} rate limit reached.`, `Wait a minute and send again, ${orPick}`)
        case 'busy':
            return text(`${name} is busy.`, `Send again in a moment, ${orPick}`)
        case 'timeout':
            return text(
                `${name} took too long to answer.`,
                terminal
                    ? 'Send again, or pick a faster model with /model.'
                    : 'Send again, or pick a faster model.'
            )
        case 'too_long':
            return text(
                `The conversation is longer than ${model} takes.`,
                terminal ? 'Run /compact, or start a new session.' : 'Start a new session.'
            )
        case 'bad_request':
            return text(`${name} rejected the request as not valid.`)
        case 'network':
            // the web's runs are on a cloud computer: its connection is not the user's
            if (!terminal) {
                return text(
                    `December could not reach ${name}.`,
                    'Check your connection and send again.'
                )
            }
            // the raw text of a socket error adds nothing when there is no internet
            if (failure.offline) {
                return {
                    title: 'No internet connection.',
                    action: 'Check your connection and send again.',
                }
            }
            return text(`Cannot reach ${name}.`, 'Check your connection and send again.')
        default:
            // nothing is known but the provider's own words: they are the title
            return { title: said || 'The model call failed.' }
    }
}

/** a failure as plain lines: the title, then what the provider said (saved with a session) */
export const failureLines = (
    failure: FailureRecord,
    surface: FailureSurface = 'terminal'
): string => {
    const text = describeFailure(failure, surface)
    return [text.title, text.said].filter(Boolean).join('\n')
}
