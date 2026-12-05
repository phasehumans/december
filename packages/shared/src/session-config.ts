import {
    DEFAULT_REASONING_LEVEL,
    isPickableReasoningLevel,
    normalizeReasoningLevel,
    type PickableReasoningLevel,
} from './reasoning'

/**
 * How a cloud session runs (#632). `planFirst` and `effort` can change with every message.
 * `openPullRequest` is off until the user asks for a pull request: the agent's
 * open_pull_request tool or "Create pull request" turns it on. The values are saved in
 * `SessionSettings.config` and the worker reads them for each turn.
 */
export type SessionEffort = PickableReasoningLevel

export interface SessionRunConfig {
    /** the agent writes a plan and waits for approval before it changes files */
    planFirst: boolean
    /** the reasoning level the user picked for the model (low to max) */
    effort: SessionEffort
    /** false: branch and commits only, no pull request. true: the user asked for one */
    openPullRequest: boolean
}

export const DEFAULT_SESSION_RUN_CONFIG: SessionRunConfig = {
    planFirst: false,
    // a new session starts on medium; the user picks the level beside the model
    effort: DEFAULT_REASONING_LEVEL,
    // a pull request is opened only when the user asks for one
    openPullRequest: false,
}

export const isSessionEffort = (value: unknown): value is SessionEffort =>
    isPickableReasoningLevel(value)

/** a saved effort: a level, or an old speed (fast is low, deep is high) */
export const readSessionEffort = (value: unknown): SessionEffort | undefined => {
    const level = normalizeReasoningLevel(value)
    return isPickableReasoningLevel(level) ? level : undefined
}

/** the run config saved on a session; a missing or bad field takes the fallback value */
export const readSessionRunConfig = (
    value: unknown,
    fallback: SessionRunConfig = DEFAULT_SESSION_RUN_CONFIG
): SessionRunConfig => {
    const saved =
        value && typeof value === 'object' && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : {}
    return {
        planFirst: typeof saved.planFirst === 'boolean' ? saved.planFirst : fallback.planFirst,
        effort: readSessionEffort(saved.effort) ?? fallback.effort,
        openPullRequest:
            typeof saved.openPullRequest === 'boolean'
                ? saved.openPullRequest
                : fallback.openPullRequest,
    }
}

/**
 * The session branch the worker pushed, saved in `SessionSettings.config` as
 * `pushedBranch` after each push. null when no run pushed it yet. "Create pull request"
 * and a pull request asked for in a run with no new changes open it for this branch.
 */
export const readPushedBranch = (value: unknown): string | null => {
    const saved =
        value && typeof value === 'object' && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : {}
    return typeof saved.pushedBranch === 'string' && saved.pushedBranch ? saved.pushedBranch : null
}

/** the + menu switches of a session: plugins and mcp servers turned off for it only */
export interface SessionSwitches {
    disabledPlugins: string[]
    disabledMcps: string[]
}

const readNames = (value: unknown): string[] =>
    Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
        : []

export const readSessionSwitches = (value: unknown): SessionSwitches => {
    const saved =
        value && typeof value === 'object' && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : {}
    return {
        disabledPlugins: readNames(saved.disabledPlugins),
        disabledMcps: readNames(saved.disabledMcps),
    }
}
