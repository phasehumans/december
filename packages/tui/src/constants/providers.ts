import {
    CLOUD_BYOK_PROVIDERS,
    LOCAL_PROVIDERS,
    PROVIDER_REGISTRY,
    SUBSCRIPTION_PROVIDERS,
} from '@december/shared'

export const PROVIDER_MENU_ITEMS = CLOUD_BYOK_PROVIDERS.filter(
    (entry) => entry.showInLogoGrid !== false
).map((entry) => ({
    label: entry.name,
    value: entry.id,
}))

export interface ProviderMenuItem {
    label: string
    value: string
    isSubscription?: boolean
    isLocal?: boolean
    section?: 'subscription' | 'popular' | 'all'
    status?: string
}

export const SUBSCRIPTION_PROVIDER_ITEMS: ProviderMenuItem[] = SUBSCRIPTION_PROVIDERS.map(
    (entry) => ({
        label: entry.name,
        value: entry.id,
        isSubscription: true,
        section: 'subscription',
    })
)

export const LOCAL_PROVIDER_ITEMS: ProviderMenuItem[] = LOCAL_PROVIDERS.map((entry) => ({
    label: entry.name,
    value: entry.id,
    isLocal: true,
    status: 'local',
    section: 'all',
}))

export const BYOK_PROVIDER_ITEMS: ProviderMenuItem[] = [
    ...PROVIDER_MENU_ITEMS.map((item) => ({
        ...item,
        section: 'all' as const,
    })),
    ...LOCAL_PROVIDER_ITEMS,
].sort((a, b) => a.label.toLowerCase().localeCompare(b.label.toLowerCase()))

export const UNIFIED_PROVIDER_MENU_ITEMS: ProviderMenuItem[] = [
    ...SUBSCRIPTION_PROVIDER_ITEMS,
    ...BYOK_PROVIDER_ITEMS,
]

const registryNames: Record<string, string> = {}
const registryKeyUrls: Record<string, string> = {}
const registryKeyNotes: Record<string, string> = {}

for (const entry of PROVIDER_REGISTRY) {
    registryNames[entry.id] = entry.name
    if (entry.keyUrl) registryKeyUrls[entry.id] = entry.keyUrl
    if (entry.keyHint) {
        registryKeyNotes[entry.id] = entry.keyHint.startsWith('(')
            ? ` ${entry.keyHint}`
            : ` · ${entry.keyHint.charAt(0).toLowerCase()}${entry.keyHint.slice(1)}`
    }
    for (const alias of entry.aliases ?? []) {
        if (!registryNames[alias]) registryNames[alias] = entry.name
        if (entry.keyUrl && !registryKeyUrls[alias]) registryKeyUrls[alias] = entry.keyUrl
    }
}

export const PROVIDER_NAMES: Record<string, string> = {
    ...registryNames,
    codex: 'OpenAI (Codex)',
    gemini: 'Google Gemini',
    december_proxy: 'December Proxy',
    qwen: 'Qwen',
    'dashscope-cn': 'Qwen (DashScope China)',
    'dashscope-intl': 'Qwen (DashScope International)',
    'siliconflow-cn': 'SiliconFlow (China)',
    siliconcloud: 'SiliconFlow (China)',
    zai: 'ZAI',
    zhipu: 'Zhipu AI (GLM)',
    zhipuai: 'Zhipu AI (GLM)',
    mimo: 'Xiaomi (MiMo)',
    xAI: 'xAI',
}

export const PROVIDER_KEY_URLS: Record<string, string> = {
    ...registryKeyUrls,
    alibaba: 'https://modelstudio.console.alibabacloud.com/ap-southeast-1/settings/api-key',
    'dashscope-intl':
        'https://modelstudio.console.alibabacloud.com/ap-southeast-1/settings/api-key',
    'siliconflow-intl': 'https://cloud.siliconflow.com/account/ak',
}

export const PROVIDER_KEY_NOTES: Record<string, string> = registryKeyNotes

export function formatProviderName(provider?: string): string {
    if (!provider) return 'Provider'
    return PROVIDER_NAMES[provider] || provider.charAt(0).toUpperCase() + provider.slice(1)
}
