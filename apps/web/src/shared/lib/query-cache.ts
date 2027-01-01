import { dehydrate, hydrate } from '@tanstack/react-query'

import { clearRememberedCounts } from './rememberedCount'

import type { QueryClient, QueryKey } from '@tanstack/react-query'

/**
 * Standardized stale times across the client application.
 */
export const CACHE_PRESETS = {
    STATIC: 10 * 60 * 1000, // 10 minutes: user profile, settings, integration statuses
    SEMI_STATIC: 2 * 60 * 1000, // 2 minutes: repo lists, plans, model configs
    DYNAMIC: 30 * 1000, // 30 seconds: session listings, notification counts
    REALTIME: 0, // 0 seconds: active chat stream, live diffs
} as const

/**
 * Standardized garbage collection (cache hold) times.
 */
export const GC_PRESETS = {
    LONG: 60 * 60 * 1000, // 1 hour: static configurations
    STANDARD: 15 * 60 * 1000, // 15 minutes: general entities
    SHORT: 5 * 60 * 1000, // 5 minutes: transient list results
} as const

export const DEFAULT_PERSIST_KEY = 'december_query_cache'

/** what a reload shows at once, before the server answers: the account, the sidebar and Home */
const PERSISTED_ROOTS = ['profile', 'quickinfo', 'billing-overview', 'github-repos']

/** the short session lists (sidebar Recent, Home tabs) and their counts; no search results */
const PERSISTED_SESSION_LIST_LIMIT = 20

export const DEFAULT_PERSIST_WHITELIST = (key: QueryKey): boolean => {
    const [root, second] = key
    if (typeof root !== 'string') return false
    if (PERSISTED_ROOTS.includes(root)) return true
    if (root !== 'sessions') return false
    if (second === 'counts') return key.length === 2
    if (key.length !== 2 || !second || typeof second !== 'object') return false
    const filters = second as { limit?: unknown; search?: unknown }
    return (
        !filters.search &&
        typeof filters.limit === 'number' &&
        filters.limit <= PERSISTED_SESSION_LIST_LIMIT
    )
}

type PersistWhitelist = string[] | ((key: QueryKey) => boolean)

const isPersisted = (key: QueryKey, whitelist: PersistWhitelist) => {
    if (typeof whitelist === 'function') return whitelist(key)
    const firstPart = key[0]
    return typeof firstPart === 'string' && whitelist.includes(firstPart)
}

interface PersistedCachePayload {
    timestamp: number
    queries: any[]
    mutations: any[]
}

const getStorage = (): Storage | null => {
    if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage
    }
    if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
        return (globalThis as any).localStorage
    }
    return null
}

/**
 * Persists whitelisted successful queries to browser localStorage using TanStack Query dehydrate.
 */
export const persistQueryCache = (
    queryClient: QueryClient,
    storageKey = DEFAULT_PERSIST_KEY,
    whitelist: PersistWhitelist = DEFAULT_PERSIST_WHITELIST
): void => {
    const storage = getStorage()
    if (!storage) {
        return
    }

    try {
        const dehydrated = dehydrate(queryClient, {
            shouldDehydrateQuery: (query) => {
                if (query.state.status !== 'success') {
                    return false
                }
                return isPersisted(query.queryKey, whitelist)
            },
        })

        const payload: PersistedCachePayload = {
            timestamp: Date.now(),
            queries: dehydrated.queries,
            mutations: dehydrated.mutations,
        }

        storage.setItem(storageKey, JSON.stringify(payload))
    } catch {
        // Intentionally swallowed: quota exceeded or private browsing storage access denial
    }
}

/**
 * Hydrates previously persisted queries into the provided QueryClient instance.
 */
export const restoreQueryCache = (
    queryClient: QueryClient,
    storageKey = DEFAULT_PERSIST_KEY,
    maxAgeMs = 24 * 60 * 60 * 1000
): boolean => {
    const storage = getStorage()
    if (!storage) {
        return false
    }

    try {
        const raw = storage.getItem(storageKey)
        if (!raw) {
            return false
        }

        const parsed = JSON.parse(raw) as PersistedCachePayload
        if (!parsed || !parsed.timestamp || !Array.isArray(parsed.queries)) {
            storage.removeItem(storageKey)
            return false
        }

        // Expire persisted cache older than maxAgeMs
        if (Date.now() - parsed.timestamp > maxAgeMs) {
            storage.removeItem(storageKey)
            return false
        }

        hydrate(queryClient, {
            queries: parsed.queries,
            mutations: parsed.mutations || [],
        })

        return true
    } catch {
        // Intentionally swallowed: corrupted localStorage entry removed safely
        try {
            storage.removeItem(storageKey)
        } catch {
            // Intentionally swallowed: localStorage access blocked
        }
        return false
    }
}

/**
 * Purges persisted cache from localStorage (e.g. on user sign out).
 */
export const clearPersistedQueryCache = (storageKey = DEFAULT_PERSIST_KEY): void => {
    const storage = getStorage()
    if (!storage) {
        return
    }

    try {
        storage.removeItem(storageKey)
    } catch {
        // Intentionally swallowed: storage access error
    }
}

/**
 * Forgets everything cached for the last signed-in user, in memory and in localStorage.
 * Call it when a user signs in or out: the persisted cache only gets rewritten on query
 * updates, so a removed query would otherwise come back from localStorage on the next load
 * (for example the previous account's profile, which would skip the onboarding redirect).
 */
export const resetUserQueryCache = (
    queryClient: QueryClient,
    storageKey = DEFAULT_PERSIST_KEY
): void => {
    // every query is per user (profile, billing, keys, sessions...), so drop them all
    queryClient.removeQueries()
    clearPersistedQueryCache(storageKey)
    clearRememberedCounts()
}

/**
 * Initializes query cache persistence with debounced sync on query updates.
 */
export const initQueryCachePersistence = (
    queryClient: QueryClient,
    storageKey = DEFAULT_PERSIST_KEY,
    whitelist: PersistWhitelist = DEFAULT_PERSIST_WHITELIST,
    { restore = true }: { restore?: boolean } = {}
): (() => void) => {
    // 1. Hydrate saved cache immediately (the app restores it before its first render instead)
    if (restore) restoreQueryCache(queryClient, storageKey)

    // 2. Debounce persistence writes
    let debounceTimer: ReturnType<typeof setTimeout> | null = null

    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
        if (event.type === 'updated' && event.query.state.status === 'success') {
            if (isPersisted(event.query.queryKey, whitelist)) {
                if (debounceTimer) {
                    clearTimeout(debounceTimer)
                }
                debounceTimer = setTimeout(() => {
                    persistQueryCache(queryClient, storageKey, whitelist)
                }, 1000)
            }
        }
    })

    return () => {
        if (debounceTimer) {
            clearTimeout(debounceTimer)
        }
        unsubscribe()
    }
}
