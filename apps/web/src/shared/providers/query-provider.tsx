import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect } from 'react'

import {
    DEFAULT_PERSIST_KEY,
    DEFAULT_PERSIST_WHITELIST,
    GC_PRESETS,
    initQueryCachePersistence,
    restoreQueryCache,
} from '../lib/query-cache'

export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: 60 * 1000, // 1 minute default stale time eliminates thrashing on tab switch
            gcTime: GC_PRESETS.STANDARD, // 15 minutes in-memory garbage collection time
            refetchOnWindowFocus: true,
            retry: 1,
        },
    },
})

// the saved cache goes in before the first render, so a reload shows the sidebar, Home and the
// account at once (they still read again in the background, as the saved copies are stale)
if (restoreQueryCache(queryClient)) {
    // saved copies show at once but always read again when their screen mounts, even one
    // saved a few seconds ago (a run may have ended in between)
    void queryClient.invalidateQueries({ refetchType: 'none' })
}

export const QueryProvider = ({ children }: { children: React.ReactNode }) => {
    useEffect(() => {
        const unsubscribe = initQueryCachePersistence(
            queryClient,
            DEFAULT_PERSIST_KEY,
            DEFAULT_PERSIST_WHITELIST,
            { restore: false }
        )
        return () => {
            unsubscribe()
        }
    }, [])

    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}
