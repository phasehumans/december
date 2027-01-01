import { DOCS_INDEX } from './docsIndex.generated'

import type { BackendSession } from '@/features/sessions/api/session'

import { formatDay } from '@/shared/lib/format'

export type SearchGroup =
    | 'Sessions'
    | 'This session'
    | 'Actions'
    | 'Navigation'
    | 'Repositories'
    | 'Settings'
    | 'Docs'

export interface SearchItem {
    id: string
    group: SearchGroup
    label: string
    keywords?: string[]
    /** session rows: repo name and compact time on the right */
    repo?: string | null
    time?: string | null
    /** action rows: a few grey characters on the right (#412, a count) */
    meta?: string
    /** session rows: the run state, shown as in every list (R7) */
    vmStatus?: string | null
    sandboxStatus?: string | null
    needsAnswer?: boolean
    /** Cmd+Enter opens this in a new tab */
    href?: string
    /** always opens in a new tab (docs, legal) */
    external?: boolean
    /** label flashed on the row before the modal closes */
    flashLabel?: string
    /** shows only in a search, not in the list of an empty input */
    typedOnly?: boolean
    /** the row asks with this label first; a second Enter or click runs it */
    confirmLabel?: string
    run: () => void
}

export type SearchRow =
    | { kind: 'item'; item: SearchItem; indexes: number[] }
    | { kind: 'ask'; prompt: string }

export interface SearchSection {
    key: string
    title: string | null
    rows: SearchRow[]
    isAsk?: boolean
}

export { CLI_INSTALL_COMMAND } from '@/shared/lib/cliInstallCommand'

/** most results each group shows while searching */
export const GROUP_LIMIT: Record<SearchGroup, number> = {
    Sessions: 6,
    'This session': 6,
    Actions: 6,
    Navigation: 4,
    Repositories: 4,
    Settings: 4,
    Docs: 4,
}

export const SETTINGS_PAGES: { id: string; label: string; path: string; keywords: string[] }[] = [
    {
        id: 'account',
        label: 'Account',
        path: '/settings/account',
        keywords: [
            'profile',
            'email',
            'avatar',
            'user',
            'name',
            'security',
            'preferences',
            'send key',
            'sound',
            'shortcuts',
            'keyboard',
        ],
    },
    {
        id: 'repositories',
        label: 'Repositories',
        path: '/settings/repositories',
        keywords: [
            'repos',
            'github',
            'git',
            'branch',
            'code',
            'accounts',
            'integrations',
            'connectors',
            'sync',
            'codebase',
        ],
    },
    {
        id: 'pull-requests',
        label: 'Pull requests',
        path: '/settings/pull-requests',
        keywords: ['prs', 'pr', 'github', 'review', 'draft', 'auto'],
    },
    {
        id: 'sandbox',
        label: 'Sandbox',
        path: '/settings/sandbox',
        keywords: ['environment', 'vm', 'container', 'setup', 'runtime'],
    },
    {
        id: 'connections',
        label: 'Connections',
        path: '/settings/connections/plugins',
        keywords: ['plugins', 'skills', 'mcp', 'memory', 'rules', 'tools'],
    },
    {
        id: 'plugins',
        label: 'Plugins',
        path: '/settings/connections/plugins',
        keywords: ['marketplace', 'extensions', 'install', 'connections'],
    },
    {
        id: 'skills',
        label: 'Skills',
        path: '/settings/connections/skills',
        keywords: ['skill.md', 'commands', 'instructions', 'connections'],
    },
    {
        id: 'mcps',
        label: 'MCPs',
        path: '/settings/connections/mcps',
        keywords: ['mcp', 'model context protocol', 'servers', 'tools', 'connections'],
    },
    {
        id: 'memory',
        label: 'Memory',
        path: '/settings/connections/memory',
        keywords: [
            'memories',
            'notes',
            'remember',
            'rules',
            'agents.md',
            'instructions',
            'guidelines',
            'connections',
        ],
    },
    {
        id: 'secrets',
        label: 'Secrets',
        path: '/settings/secrets',
        keywords: ['api key', 'tokens', 'credentials', 'env', 'variables'],
    },
    {
        id: 'models',
        label: 'API keys',
        path: '/settings/models',
        keywords: [
            'model',
            'model source',
            'credits',
            'wallet',
            'byok',
            'own key',
            'your keys',
            'provider',
            'openai',
            'anthropic',
        ],
    },
    {
        id: 'billing',
        label: 'Billing',
        path: '/settings/billing',
        keywords: ['credits', 'payment', 'invoices', 'receipts', 'wallet', 'pricing'],
    },
    {
        id: 'usage',
        label: 'Usage',
        path: '/settings/usage',
        keywords: ['quotas', 'tokens', 'metrics', 'stats', 'analytics'],
    },
]

export const docsPages = (webUrl: string) => [
    ...DOCS_INDEX.map((page) => ({
        id: `docs-${page.slug || 'index'}`,
        label: page.title,
        keywords: page.keywords,
        href: `${webUrl}/docs${page.slug ? `/${page.slug}` : ''}`,
    })),
    {
        id: 'docs-privacy',
        label: 'Privacy policy',
        keywords: ['legal', 'privacy', 'data', 'gdpr'],
        href: `${webUrl}/privacy`,
    },
    {
        id: 'docs-terms',
        label: 'Terms of service',
        keywords: ['legal', 'terms', 'tos', 'agreement'],
        href: `${webUrl}/terms`,
    },
]

export const sessionRepoLabel = (session: BackendSession): string | null => {
    if (session.githubRepoName) return session.githubRepoName
    if (!session.repoUrl) return null
    const last = session.repoUrl
        .replace(/\.git$/, '')
        .split('/')
        .filter(Boolean)
        .pop()
    return last || null
}

/** the words of the lists (T17): "just now", "12m ago", "5h ago", "3d ago", then "Nov 4" */
export const compactTime = (iso?: string | null, now = Date.now()): string | null => {
    if (!iso) return null
    const date = new Date(iso)
    if (isNaN(date.getTime())) return null
    const mins = Math.floor(Math.max(0, now - date.getTime()) / 60000)
    if (mins < 1) return 'just now'
    if (mins < 60) return `${mins}m ago`
    const hours = Math.floor(mins / 60)
    if (hours < 24) return `${hours}h ago`
    const days = Math.floor(hours / 24)
    if (days < 7) return `${days}d ago`
    return formatDay(date)
}
