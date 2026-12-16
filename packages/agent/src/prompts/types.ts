import type { EnvironmentInfo } from './environment'
import type { DiscoveredSkill } from '@december/shared'

export type ModelTier = 'reasoning' | 'compact' | 'frontier'
export type ModelFamily = 'anthropic' | 'google' | 'openai' | 'deepseek' | 'generic'

export interface AssembleSystemPromptOptions {
    baseSystemPrompt?: string
    workspaceDir: string
    skills?: DiscoveredSkill[]
    rules?: { path: string; content: string }[]
    userRules?: string
    availableSecrets?: string[]
    /** the machine and the repository at the start of the session: the <environment> block */
    environment?: EnvironmentInfo
    /** a cloud run adds CLOUD_RUN_RULES: nobody watches it, so it works until the task is done */
    runtime?: 'cloud' | 'cli'
}
