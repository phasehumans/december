import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { scoreItem } from './fuzzy'
import {
    GROUP_LIMIT,
    SETTINGS_PAGES,
    compactTime,
    docsPages,
    sessionRepoLabel,
    type SearchGroup,
    type SearchItem,
    type SearchRow,
    type SearchSection,
} from './searchItems'
import { useSearchActions, type SearchCommands } from './useSearchActions'

import type { BackendSession } from '@/features/sessions/api/session'

import { requestHomePrefill } from '@/features/home/prefill'
import { profileAPI, toRepoList } from '@/features/profile/api/profile'
import { sessionAPI } from '@/features/sessions/api/session'
import { useSessions } from '@/features/sessions/hooks/useSessions'
import { getWebUrl } from '@/shared/config/env'

interface SearchModelOptions {
    isOpen: boolean
    query: string
    isAuthenticated?: boolean
    isMobile: boolean
    onNewThread?: () => void
    onOpenSession?: (sessionId: string) => void
    isSidebarCollapsed?: boolean
    /** what the action rows run */
    commands: Omit<SearchCommands, 'startNewSession'>
}

const SESSION_SEARCH_DEBOUNCE_MS = 150
/** AI filters wait for a pause in typing, and only run for descriptions */
const AI_SEARCH_DEBOUNCE_MS = 500
const AI_SEARCH_MIN_WORDS = 2
const RECENT_SESSION_COUNT = 5

const useDebounced = (value: string, delay: number) => {
    const [debounced, setDebounced] = useState(value)
    useEffect(() => {
        const timer = setTimeout(() => setDebounced(value), delay)
        return () => clearTimeout(timer)
    }, [value, delay])
    return debounced
}

const itemRow = (item: SearchItem, indexes: number[] = []): SearchRow => ({
    kind: 'item',
    item,
    indexes,
})

export const useSearchModel = (options: SearchModelOptions) => {
    const {
        isOpen,
        query,
        isAuthenticated,
        isMobile,
        onNewThread,
        onOpenSession,
        isSidebarCollapsed,
        commands,
    } = options
    const navigate = useNavigate()

    const trimmed = query.trim()
    const isCommandMode = trimmed.startsWith('>')
    const searchText = isCommandMode ? trimmed.slice(1).trim() : trimmed
    const debouncedSearch = useDebounced(
        isCommandMode ? '' : searchText,
        SESSION_SEARCH_DEBOUNCE_MS
    )

    // the modal is always mounted (sidebar and phone menu): its list loads when it opens
    const { data: recentData } = useSessions(undefined, {
        enabled: Boolean(isOpen && isAuthenticated),
    })
    const { data: searchData, isFetching: isTitleSearchFetching } = useQuery({
        // not under ['sessions']: a run end or a pin reads the lists again, not a search
        queryKey: ['session-search', 'title', debouncedSearch],
        queryFn: () =>
            sessionAPI.getSessions({
                type: 'WEB',
                search: debouncedSearch,
                searchIn: 'title',
                isArchived: false,
                limit: GROUP_LIMIT.Sessions,
            }),
        enabled: Boolean(isOpen && isAuthenticated && debouncedSearch),
        staleTime: 30_000,
    })
    const { data: repos = [] } = useQuery({
        queryKey: ['github-repos'],
        queryFn: profileAPI.getGithubRepos,
        enabled: Boolean(isOpen && isAuthenticated),
        staleTime: 5 * 60_000,
        retry: false,
        select: (data) => toRepoList(data).repos,
    })

    const startNewSession = useMemo(
        () => () => {
            if (onNewThread) onNewThread()
            else navigate('/')
        },
        [onNewThread, navigate]
    )

    const sessionItem = useMemo(
        () =>
            (session: BackendSession): SearchItem => ({
                id: `session-${session.id}`,
                group: 'Sessions',
                label: session.title || session.projectName || 'Untitled session',
                repo: isMobile ? null : sessionRepoLabel(session),
                time: compactTime(session.updatedAt),
                vmStatus: session.vmStatus ?? null,
                sandboxStatus: session.sandboxStatus ?? null,
                needsAnswer: session.needsAnswer === true,
                href: `${window.location.origin}/sessions/${session.id}`,
                run: () => onOpenSession?.(session.id),
            }),
        [isMobile, onOpenSession]
    )

    const recentSessions = useMemo(
        () => (recentData?.sessions ?? []).filter((s) => !s.isArchived && s.type !== 'SEARCH'),
        [recentData?.sessions]
    )

    const { sessionItems, actions, navigation } = useSearchActions({
        ...commands,
        startNewSession,
        isOpen,
        isAuthenticated,
        isMobile,
        isSidebarCollapsed,
        recentSessions: recentData?.sessions,
    })

    const settings = useMemo<SearchItem[]>(
        () =>
            isAuthenticated
                ? SETTINGS_PAGES.map((page) => ({
                      id: `settings-${page.id}`,
                      group: 'Settings' as const,
                      label: page.label,
                      keywords: page.keywords,
                      href: `${window.location.origin}${page.path}`,
                      run: () => navigate(page.path),
                  }))
                : [],
        [isAuthenticated, navigate]
    )

    const docs = useMemo<SearchItem[]>(
        () =>
            docsPages(getWebUrl()).map((page) => ({
                ...page,
                group: 'Docs' as const,
                external: true,
                run: () => window.open(page.href, '_blank', 'noopener,noreferrer'),
            })),
        []
    )

    const repoItems = useMemo<SearchItem[]>(
        () =>
            isAuthenticated
                ? repos.map((repo) => ({
                      id: `repo-${repo.id}`,
                      group: 'Repositories' as const,
                      label: repo.name,
                      keywords: [repo.fullName.toLowerCase(), repo.owner.login.toLowerCase()],
                      run: () => {
                          startNewSession()
                          requestHomePrefill({ repo })
                      },
                  }))
                : [],
        [isAuthenticated, repos, startNewSession]
    )

    const plainSections = useMemo<SearchSection[]>(() => {
        if (!trimmed) {
            const shown = (items: SearchItem[]) =>
                items.filter((item) => !item.typedOnly).map((item) => itemRow(item))
            const result: SearchSection[] = []
            if (isAuthenticated && recentSessions.length > 0) {
                result.push({
                    key: 'recent',
                    title: 'Recent sessions',
                    rows: recentSessions
                        .slice(0, RECENT_SESSION_COUNT)
                        .map((s) => itemRow(sessionItem(s))),
                })
            }
            // under Recent sessions: Enter on an empty search still opens the latest one (L2)
            if (sessionItems.length > 0) {
                result.push({
                    key: 'this-session',
                    title: 'This session',
                    rows: shown(sessionItems),
                })
            }
            result.push(
                { key: 'actions', title: 'Actions', rows: shown(actions) },
                { key: 'navigation', title: 'Navigation', rows: shown(navigation) }
            )
            if (settings.length > 0) {
                result.push({
                    key: 'settings',
                    title: 'Settings',
                    rows: settings.map((s) => itemRow(s)),
                })
            }
            if (!isAuthenticated) {
                result.push({
                    key: 'docs',
                    title: 'Docs',
                    rows: docs.slice(0, 5).map((d) => itemRow(d)),
                })
            }
            return result
        }

        if (isCommandMode && !searchText) {
            return [
                ...(sessionItems.length
                    ? [
                          {
                              key: 'this-session',
                              title: 'This session',
                              rows: sessionItems.map((item) => itemRow(item)),
                          },
                      ]
                    : []),
                {
                    key: 'actions',
                    title: 'Actions',
                    rows: actions.map((a) => itemRow(a)),
                },
                {
                    key: 'navigation',
                    title: 'Navigation',
                    rows: navigation.map((n) => itemRow(n)),
                },
                ...(settings.length
                    ? [
                          {
                              key: 'settings',
                              title: 'Settings',
                              rows: settings.map((s) => itemRow(s)),
                          },
                      ]
                    : []),
            ]
        }

        // sessions: server title matches plus fuzzy matches over the cached recent list
        const sessionPool = new Map<string, BackendSession>()
        if (!isCommandMode && isAuthenticated) {
            for (const s of searchData?.sessions ?? []) {
                if (!s.isArchived && s.type !== 'SEARCH') sessionPool.set(s.id, s)
            }
            for (const s of recentSessions) sessionPool.set(s.id, s)
        }
        const pool: SearchItem[] = isCommandMode
            ? [...sessionItems, ...actions, ...navigation, ...settings]
            : [
                  ...[...sessionPool.values()].map(sessionItem),
                  ...sessionItems,
                  ...actions,
                  ...navigation,
                  ...repoItems,
                  ...settings,
                  ...docs,
              ]

        const groups = new Map<SearchGroup, { row: SearchRow; score: number }[]>()
        for (const item of pool) {
            const match = scoreItem(searchText, item.label, item.keywords)
            if (!match) continue
            const list = groups.get(item.group) ?? []
            list.push({ row: itemRow(item, match.indexes), score: match.score })
            groups.set(item.group, list)
        }

        const result: SearchSection[] = [...groups.entries()]
            .map(([group, list]) => {
                const sorted = list.sort((a, b) => b.score - a.score).slice(0, GROUP_LIMIT[group])
                return { group, rows: sorted.map((e) => e.row), best: sorted[0].score }
            })
            // the group with the strongest match comes first
            .sort((a, b) => b.best - a.best)
            .map(({ group, rows }) => ({ key: group, title: group, rows }))

        if (!isCommandMode) {
            result.push({
                key: 'ask',
                title: null,
                isAsk: true,
                rows: [{ kind: 'ask', prompt: trimmed }],
            })
        }
        return result
    }, [
        trimmed,
        isCommandMode,
        searchText,
        isAuthenticated,
        recentSessions,
        searchData?.sessions,
        sessionItem,
        sessionItems,
        actions,
        navigation,
        settings,
        docs,
        repoItems,
    ])

    // AI filters: only when plain matching found no session for a description of 2+ words,
    // after the title search settles and typing pauses. Charged per call on the server.
    const aiText = useDebounced(isCommandMode ? '' : searchText, AI_SEARCH_DEBOUNCE_MS)
    const wordCount = searchText.split(/\s+/).filter(Boolean).length
    const plainHasSessions = plainSections.some((section) => section.key === 'Sessions')
    const isTitleSearchSettled = debouncedSearch === searchText && !isTitleSearchFetching
    const isAiEnabled = Boolean(
        isOpen &&
        isAuthenticated &&
        !isCommandMode &&
        wordCount >= AI_SEARCH_MIN_WORDS &&
        !plainHasSessions &&
        isTitleSearchSettled &&
        aiText === searchText
    )
    const { data: aiData, isFetching: isAiFetching } = useQuery({
        // not under ['sessions']: the AI search (a model call) must not run again each time a
        // run ends or a list changes while the modal is open
        queryKey: ['session-search', 'smart', aiText.toLowerCase()],
        queryFn: ({ signal }) => sessionAPI.smartSearchSessions(aiText, signal),
        enabled: isAiEnabled,
        staleTime: 10 * 60_000,
        retry: false,
    })

    const sections = useMemo<SearchSection[]>(() => {
        // nothing found or not applied: the list stays as it was
        if (!isAiEnabled || !aiData?.applied || aiData.sessions.length === 0) return plainSections
        return [
            {
                key: 'ai-sessions',
                title: 'Sessions',
                rows: aiData.sessions.map((session) => itemRow(sessionItem(session))),
            },
            ...plainSections,
        ]
    }, [isAiEnabled, aiData, plainSections, sessionItem])

    const askDecember = useMemo(
        () => (prompt: string) => {
            startNewSession()
            if (isAuthenticated) {
                requestHomePrefill({ prompt })
            }
        },
        [startNewSession, isAuthenticated]
    )

    return { sections, askDecember, isAiSearching: isAiEnabled && isAiFetching }
}
