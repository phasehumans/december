import type { Tool, DiscoveredSkill } from '@december/shared'

export type ModelTier = 'reasoning' | 'compact' | 'frontier'
export type ModelFamily = 'anthropic' | 'google' | 'openai' | 'deepseek' | 'generic'

export interface AssembleSystemPromptOptions {
    baseSystemPrompt?: string
    workspaceDir: string
    tools?: Tool[]
    modelOptions?: Record<string, any>
    thinkingLevel?: string
    skills?: DiscoveredSkill[]
    rules?: { path: string; content: string }[]
    userRules?: string
    availableSecrets?: string[]
    lean?: boolean
    /** a cloud run adds CLOUD_RUN_RULES: nobody watches it, so it works until the task is done */
    runtime?: 'cloud' | 'cli'
}
