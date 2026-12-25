import { normalizeNotifyMode } from '@december/tui'

import { formatDollars } from './utils/cost-limit'
import { ensureValidModelForProvider, getModelLabel } from './utils/models'

import type { DecemberConfig } from './config'
import type { SettingItem } from '@december/tui'

/** Default provider when the config names none, same as session startup */
const DEFAULT_PROVIDER = 'gemini'

/**
 * The rows of the /settings overlay, with the values that are in effect. A key that is not
 * set shows the default that the runtime uses, not "off".
 */
export function buildSettingsFromConfig(
    cfg: DecemberConfig,
    provider?: string,
    model?: string
): SettingItem[] {
    const settingsProvider = provider || cfg.activeProvider || DEFAULT_PROVIDER
    return [
        { id: 'provider', title: 'Provider', value: settingsProvider },
        {
            id: 'model',
            title: 'Model',
            value: getModelLabel(
                model || ensureValidModelForProvider(settingsProvider, cfg.activeModel)
            ),
        },
        {
            id: 'tool_permission',
            title: 'Tool permission',
            value: cfg.toolPermission || 'always-proceed',
        },
        { id: 'pathguard', title: 'Path guard', value: cfg.pathGuard === false ? 'off' : 'on' },
        {
            id: 'non_workspace',
            title: 'Files outside workspace',
            value: cfg.nonWorkspaceAccess ? 'on' : 'off',
        },
        {
            id: 'session_cost_limit',
            title: 'Session cost limit',
            value: cfg.sessionCostLimit ? formatDollars(cfg.sessionCostLimit) : 'off',
        },
        { id: 'thinking_level', title: 'Thinking level', value: cfg.thinkingLevel || 'medium' },
        { id: 'show_thinking', title: 'Show thinking', value: cfg.showThinking || 'short' },
        { id: 'steering_mode', title: 'Steering', value: cfg.steeringMode || 'all' },
        {
            id: 'browser_visible',
            title: 'Browser window',
            // Same rule as the browser runner: unset means visible
            value: cfg.browserVisible === false ? 'off' : 'on',
        },
        { id: 'notify', title: 'Notify me', value: normalizeNotifyMode(cfg.notify) },
        {
            id: 'prompt_suggestions',
            title: 'Prompt suggestions',
            // A6-A: unset means on
            value: cfg.promptSuggestions === false ? 'off' : 'on',
        },
        // #706: only a signed-in user has an account to read; unset means on
        ...(cfg.decemberToken
            ? [
                  {
                      id: 'account_memory',
                      title: 'Account memory',
                      value: cfg.accountMemory === false ? 'off' : 'on',
                  },
                  {
                      id: 'account_skills',
                      title: 'Account skills',
                      value: cfg.accountSkills === false ? 'off' : 'on',
                  },
              ]
            : []),
    ]
}
