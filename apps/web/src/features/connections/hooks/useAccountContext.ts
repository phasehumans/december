import { useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import { memoryAPI, type ApiMemory, type MemoryList } from '../api/memory'

import { CACHE_PRESETS } from '@/shared/lib/query-cache'

// what December remembers (connections, memory tab). the old account rules are memories from
// the user now (M1). every change goes to the api, and the cached list takes the answer

export const CONNECTIONS_MEMORY_KEY = ['connections', 'memory'] as const

export const useMemories = () => {
    const queryClient = useQueryClient()
    const query = useQuery({
        queryKey: CONNECTIONS_MEMORY_KEY,
        queryFn: memoryAPI.listMemories,
        staleTime: CACHE_PRESETS.DYNAMIC,
    })

    const change = React.useCallback(
        async (update: (data: MemoryList) => MemoryList) => {
            if (queryClient.getQueryData(CONNECTIONS_MEMORY_KEY) === undefined) {
                await queryClient.invalidateQueries({ queryKey: CONNECTIONS_MEMORY_KEY })
                return
            }
            await queryClient.cancelQueries({ queryKey: CONNECTIONS_MEMORY_KEY })
            queryClient.setQueryData<MemoryList>(CONNECTIONS_MEMORY_KEY, (data) =>
                data ? update(data) : data
            )
        },
        [queryClient]
    )

    /** the switch moves at once and moves back when the server refuses */
    const setEnabled = React.useCallback(
        async (enabled: boolean) => {
            await change((data) => ({ ...data, enabled }))
            try {
                const saved = await memoryAPI.setMemoryEnabled(enabled)
                await change((data) => ({ ...data, enabled: saved.enabled }))
            } catch (error) {
                await change((data) => ({ ...data, enabled: !enabled }))
                throw error
            }
        },
        [change]
    )

    const addMemory = React.useCallback(
        async (content: string) => {
            const saved = await memoryAPI.addMemory(content)
            await change((data) => ({
                ...data,
                memories: [saved, ...data.memories.filter((row) => row.id !== saved.id)],
            }))
            return saved
        },
        [change]
    )

    const updateMemory = React.useCallback(
        async (id: string, content: string) => {
            const saved = await memoryAPI.updateMemory(id, { content })
            // the list is newest saved first, so an edit keeps its place
            await change((data) => ({
                ...data,
                memories: data.memories.map((row) => (row.id === id ? saved : row)),
            }))
            return saved
        },
        [change]
    )

    /** the switch of one memory (M3) moves at once and moves back when the server refuses */
    const setMemoryOn = React.useCallback(
        async (id: string, enabled: boolean) => {
            const patch = (value: boolean) =>
                change((data) => ({
                    ...data,
                    memories: data.memories.map((row) =>
                        row.id === id ? { ...row, enabled: value } : row
                    ),
                }))
            await patch(enabled)
            try {
                const saved = await memoryAPI.updateMemory(id, { enabled })
                await change((data) => ({
                    ...data,
                    memories: data.memories.map((row) => (row.id === id ? saved : row)),
                }))
            } catch (error) {
                await patch(!enabled)
                throw error
            }
        },
        [change]
    )

    const deleteMemory = React.useCallback(
        async (id: string) => {
            await memoryAPI.deleteMemory(id)
            await change((data) => ({
                ...data,
                memories: data.memories.filter((row) => row.id !== id),
            }))
        },
        [change]
    )

    const deleteAll = React.useCallback(async () => {
        await memoryAPI.deleteAllMemories()
        await change((data) => ({ ...data, memories: [] }))
    }, [change])

    return {
        enabled: query.data?.enabled ?? false,
        memories: query.data?.memories ?? ([] as ApiMemory[]),
        isLoading: query.isPending,
        loadFailed: query.isError && !query.data,
        retry: query.refetch,
        setEnabled,
        addMemory,
        updateMemory,
        setMemoryOn,
        deleteMemory,
        deleteAll,
    }
}
