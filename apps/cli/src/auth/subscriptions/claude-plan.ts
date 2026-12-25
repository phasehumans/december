import type { SubscriptionTokenBundle } from './types'

/**
 * December does not sign in with a Claude plan. Anthropic allows plan sign-in only in its own
 * apps (code.claude.com/docs/en/legal-and-compliance), so Claude runs on an API key here.
 */
export const CLAUDE_PLAN_MESSAGE =
    'December cannot use a Claude plan: Anthropic allows plan sign-in only in its own apps. ' +
    'To use Claude, add an Anthropic API key with /login or `december key anthropic <key>`.'

/** the names that signed in to a Claude plan */
export const isClaudePlanProvider = (provider: string): boolean =>
    ['claude', 'anthropic'].includes((provider || '').toLowerCase().trim())

/** a Claude plan token, not an API key */
export const isClaudePlanToken = (key: string): boolean => key.trim().startsWith('sk-ant-oat')

interface ConfigWithPlans {
    activeProvider?: string
    activeModel?: string
    authPriority?: 'subscription' | 'byok' | 'december'
    providers?: Record<string, string>
    subscriptions?: Record<string, SubscriptionTokenBundle>
}

/**
 * Takes a Claude plan that an older version saved out of the config. When it was in use, the
 * session goes to the user's Anthropic key, or to what else the user has. True when it was there.
 */
export function dropClaudePlan(config: ConfigWithPlans): boolean {
    const plans = config.subscriptions
    if (!plans || (!plans.claude && !plans.anthropic)) return false
    delete plans.claude
    delete plans.anthropic
    const plansLeft = Object.keys(plans).length > 0
    if (!plansLeft) delete config.subscriptions

    const usedPlan = config.authPriority === 'subscription' || config.activeProvider === 'claude'
    if (usedPlan && isClaudePlanProvider(config.activeProvider || 'claude')) {
        if (config.providers?.anthropic) {
            config.activeProvider = 'anthropic'
        } else {
            delete config.activeProvider
            delete config.activeModel
        }
        delete config.authPriority
    } else if (config.authPriority === 'subscription' && !plansLeft) {
        delete config.authPriority
    }
    return true
}
