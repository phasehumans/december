/** the tabs of the page, in order (review N-A without Hooks). the first one opens by default */
export const CONNECTIONS_TABS = ['plugins', 'skills', 'mcps', 'memory'] as const

export type ConnectionsTab = (typeof CONNECTIONS_TABS)[number]

/** a part of the page with its own url. rules live in the Memory tab, their editor has a url */
export type ConnectionsSection = ConnectionsTab | 'rules'

export const CONNECTIONS_TAB_LABELS: Record<ConnectionsTab, string> = {
    plugins: 'Plugins',
    skills: 'Skills',
    mcps: 'MCPs',
    memory: 'Memory',
}

/** the tab each section shows under */
export const SECTION_TAB: Record<ConnectionsSection, ConnectionsTab> = {
    plugins: 'plugins',
    skills: 'skills',
    mcps: 'mcps',
    memory: 'memory',
    rules: 'memory',
}

export type BrandKey =
    | 'github'
    | 'gitlab'
    | 'slack'
    | 'linear'
    | 'sentry'
    | 'neon'
    | 'posthog'
    | 'figma'
    | 'cloudflare'
    | 'upstash'
    | 'railway'
    | 'discord'

export type SkillRunner = 'agent' | 'user'

export interface ConnectionsSkill {
    name: string
    description: string
    runs: SkillRunner
    body: string
    enabled: boolean
}

export type McpTransport = 'http' | 'sse'
export type McpAuth = 'none' | 'header'
/** `unknown`: no session has used the server yet, so nothing is known about it */
export type McpStatus = 'connected' | 'error' | 'unknown'

export interface ConnectionsMcp {
    name: string
    url: string
    transport: McpTransport
    auth: McpAuth
    headers: { key: string; value: string }[]
    status: McpStatus
    enabled: boolean
    tools: { name: string; enabled: boolean }[]
    lastError?: string
}
