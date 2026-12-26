/**
 * The words of an error card. The worker sends a code with most failures (the agent loop
 * names the provider's answer, the worker names its own steps); the card shows a short
 * title, one grey line and the buttons that fix it. The raw text stays under Details.
 */

/** what the worker said about a failed run, besides its text */
export interface RunErrorFacts {
    code?: string
    /** the provider's id, as the run used it */
    provider?: string
    /** the provider as people know it ("Anthropic") */
    providerName?: string
    /** on an own-key failure: bad_key, forbidden, no_credits or missing_key */
    keyFailure?: string
    /** a card saved by this tab before codes: an own-key failure */
    action?: 'switch_to_credits'
}

/** the facts that are set, to save on an error block */
export const errorFactsOf = (facts?: RunErrorFacts): RunErrorFacts => {
    const out: RunErrorFacts = {}
    if (!facts) return out
    if (facts.code) out.code = facts.code
    if (facts.provider) out.provider = facts.provider
    if (facts.providerName) out.providerName = facts.providerName
    if (facts.keyFailure) out.keyFailure = facts.keyFailure
    if (facts.action) out.action = facts.action
    return out
}

export type RunErrorAction =
    | 'retry'
    | 'add_credits'
    | 'switch_to_credits'
    | 'api_keys'
    | 'add_key'
    | 'replace_key'
    | 'new_session'
    | 'reload'
    | 'start_without_repo'
    | 'reconnect_github'
    | 'retry_push'
    | 'own_key'
    | 'request_free'

export interface RunErrorCopy {
    title: string
    detail?: string
    /** the first is the main button */
    actions: RunErrorAction[]
    /** the text the worker or the provider sent, under Details */
    raw?: string
}

// "socket reconnection failed": a run gives up after its tries to connect again (W2)
const STREAM_DROPPED =
    /connection was interrupted|failed to fetch|network ?error|stream body is missing|networkerror|socket reconnection failed/i

/** "Anthropic" from the facts, or null when the run did not name its provider */
export const providerNameOf = (facts: RunErrorFacts): string | null => {
    const name = facts.providerName?.trim()
    if (name && name !== 'LLM Provider') return name
    const id = facts.provider?.trim()
    if (!id || id.startsWith('december') || id.startsWith('mock')) return null
    return id.charAt(0).toUpperCase() + id.slice(1)
}

const ownKeyCopy = (facts: RunErrorFacts, raw: string): RunErrorCopy => {
    const name = providerNameOf(facts)
    switch (facts.keyFailure) {
        case 'no_credits':
            return {
                title: name
                    ? `Your ${name} account is out of credit`
                    : 'Your account is out of credit',
                detail: `Top it up on ${name ?? 'the provider'}, or run on December credits.`,
                actions: ['switch_to_credits', 'retry'],
                raw,
            }
        case 'forbidden':
            return {
                title: `${name ?? 'The provider'} refused the request`,
                detail: 'The key works, but the account cannot use this model. Check billing and region.',
                actions: ['switch_to_credits', 'replace_key'],
                raw,
            }
        case 'missing_key':
            return {
                title: name ? `No ${name} key saved` : 'No API key saved',
                detail: 'Add one, or run on December credits.',
                actions: ['switch_to_credits', 'add_key'],
            }
        default:
            return {
                title: `${name ?? 'The provider'} refused your API key`,
                detail: 'The saved key is wrong or was revoked.',
                actions: ['switch_to_credits', 'replace_key'],
                raw,
            }
    }
}

/**
 * "Could not clone acme/web. Branch "x" does not exist." as a title and a grey line. A dot
 * inside a name (acme/web.js) is not the end of the sentence: only a dot and a space are.
 */
const splitFirstSentence = (text: string): { title: string; detail?: string } => {
    const end = text.indexOf('. ')
    if (end === -1) return { title: text.replace(/\.$/, '') }
    const detail = text.slice(end + 2).trim()
    return { title: text.slice(0, end), ...(detail ? { detail } : {}) }
}

export const describeRunError = (error: string, facts: RunErrorFacts = {}): RunErrorCopy => {
    const raw = error.trim()
    const code = facts.code ?? ''
    const name = providerNameOf(facts)

    if (code.startsWith('BYOK_') || facts.action === 'switch_to_credits') {
        return ownKeyCopy(facts, raw)
    }

    switch (code) {
        case 'INSUFFICIENT_CREDITS':
        case 'NO_CREDITS':
            return {
                title: 'Out of credits',
                detail: 'Add credits to keep this session going.',
                actions: ['add_credits', 'retry'],
            }
        // R2-B: the free plan wrote its plan; the card says the free credits are used
        case 'FREE_PLAN_USED':
            return {
                title: 'Out of credits',
                detail: 'Your free credits are used. Add credits, use your own key, or request $5 free.',
                actions: ['add_credits', 'own_key', 'request_free'],
            }
        case 'WALLET_UNAVAILABLE':
            return {
                title: 'Could not check your credits',
                detail: 'Nothing was charged.',
                actions: ['retry'],
            }
        case 'NO_MODEL':
            return {
                title: 'No model picked',
                detail: 'Pick a model in the box and send again.',
                actions: [],
            }
        case 'SANDBOX_PROVISION_FAILED':
            return {
                title: 'Could not start the sandbox',
                detail: 'Tried 3 times. Your files are safe.',
                actions: ['retry'],
                raw,
            }
        // the worker of the run was killed: the run ended where it was (#689)
        case 'RUN_LOST':
            return {
                title: 'December stopped working on this',
                detail: 'Your work is kept.',
                actions: ['retry'],
            }
        // an agent works in every computer the user may run (#668)
        case 'COMPUTER_LIMIT':
            return {
                title: 'Your computers are busy',
                detail: 'Stop another session, then try again. Your prompt is saved.',
                actions: ['retry'],
            }
        case 'SANDBOX_BUSY':
            return {
                title: 'All computers are busy',
                detail: 'December is at capacity. Your prompt is saved.',
                actions: ['retry'],
            }
        case 'OVERLOADED':
            return {
                title: 'The model provider is busy',
                detail: `${name ?? 'The provider'} is overloaded right now. Retry in a moment.`,
                actions: ['retry'],
                raw,
            }
        case 'RATE_LIMITED':
            return {
                title: 'Rate limit reached',
                detail: `${name ?? 'The provider'} limits how often this model can be called. Retry in a minute.`,
                actions: ['retry'],
                raw,
            }
        case 'TIMEOUT':
            return {
                title: 'The model took too long to answer',
                detail: 'Retry, or pick a faster model.',
                actions: ['retry'],
                raw,
            }
        case 'CONTEXT_TOO_LONG':
            return {
                title: 'The model provider refused the request',
                detail: 'The conversation is longer than the model takes.',
                actions: ['retry', 'new_session'],
                raw,
            }
        case 'BAD_REQUEST':
            return {
                title: 'The model provider refused the request',
                detail: `${name ?? 'The provider'} said the request was not valid.`,
                actions: ['retry'],
                raw,
            }
        case 'MODEL_UNAVAILABLE': {
            // the first line says why (off for the plan, no tools, retired, not found): the
            // agent wrote it with describeFailure. What the provider said stays under Details
            const [first, ...rest] = raw.split('\n')
            const said = rest.join('\n').trim()
            return {
                title: first?.trim().replace(/\.$/, '') || 'This model is not available',
                detail: 'Pick another model in the box and send again.',
                actions: [],
                ...(said ? { raw: said } : {}),
            }
        }
        case 'ENDPOINT_NOT_FOUND':
            return {
                title: `${name ?? 'The provider'} could not be reached`,
                detail: 'Check the base URL for this provider.',
                actions: ['api_keys'],
                raw,
            }
        case 'REPO_CLONE_FAILED':
            // the run stopped before the agent started: try again, or go on in an empty folder
            return { ...splitFirstSentence(raw), actions: ['retry', 'start_without_repo'] }
        case 'GIT_ACCESS_LOST':
            // the work stays on the task branch in the computer: push again once access is back
            return { ...splitFirstSentence(raw), actions: ['reconnect_github', 'retry_push'] }
        case 'BAD_KEY':
        case 'FORBIDDEN':
            // December's own key on a credits run: not something the user can fix
            return { title: 'Something went wrong', actions: ['retry'], raw }
        default:
            break
    }

    // errors without a code: the web's own requests and runs from before codes
    if (/insufficient (wallet )?credits|out of credits/i.test(raw)) {
        return {
            title: 'Out of credits',
            detail: 'Add credits to keep this session going.',
            actions: ['add_credits', 'retry'],
        }
    }
    if (STREAM_DROPPED.test(raw)) {
        return {
            title: 'Connection lost',
            detail: 'The page lost the stream. Reload to see where the run is.',
            actions: ['reload'],
        }
    }
    if (/\bsign in\b/i.test(raw)) {
        return { title: 'You are signed out', detail: 'Sign in and send again.', actions: [] }
    }
    return { title: 'Something went wrong', actions: ['retry'], raw: raw || undefined }
}
