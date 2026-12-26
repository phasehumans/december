import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'

import { CLI_INSTALL_COMMAND, type SearchItem } from './searchItems'

import type { BackendSession, BackendSessionDetail } from '@/features/sessions/api/session'
import type { useSessionActions } from '@/features/sessions/hooks/useSessionActions'

import { useAppStore } from '@/app/store'
import { requestWorkspaceTab } from '@/features/preview/lib/workspaceTabRequest'
import { useAddKeyDialog } from '@/features/profile/lib/addKeyDialog'
import { sessionAPI } from '@/features/sessions/api/session'
import { useSessionLinks } from '@/features/sessions/hooks/useSessionLinks'
import { useRunningSessions } from '@/features/sessions/hooks/useSessions'
import { canStopSession } from '@/features/sessions/lib/stopSessions'
import { openSuperCrew } from '@/features/supercrew/lib/open'
import { getWebUrl } from '@/shared/config/env'
import { OPEN_INBOX_EVENT, OPEN_SHORTCUTS_EVENT } from '@/shared/lib/appEvents'

/** what the search modal hands over: the dialogs it shows and the session actions it runs */
export interface SearchCommands {
    sessionActions: ReturnType<typeof useSessionActions>
    startNewSession: () => void
    onHome?: () => void
    /** desktop only; leave out to hide the sidebar action */
    onToggleSidebar?: () => void
    onAddCredits: () => void
    onFeedback: () => void
}

interface SearchActionsOptions extends SearchCommands {
    isOpen: boolean
    isAuthenticated?: boolean
    isMobile: boolean
    isSidebarCollapsed?: boolean
    /** the sessions the modal already has, read before the open session loads */
    recentSessions?: BackendSession[]
}

const unwrapSession = (
    data: BackendSession | BackendSessionDetail | undefined
): BackendSession | undefined => (data && 'project' in data ? data.project : data) as never

/**
 * the rows of the search modal that do something: the open session ("This session"), the app
 * ("Actions") and the pages ("Navigation"). a row marked `typedOnly` shows only in a search,
 * so the list stays short when the modal opens (L1)
 */
export const useSearchActions = (options: SearchActionsOptions) => {
    const { isOpen, isAuthenticated, isMobile, isSidebarCollapsed, recentSessions } = options
    const navigate = useNavigate()
    const linksFor = useSessionLinks()
    const isActive = Boolean(isOpen && isAuthenticated)

    // the newest callbacks, so the rows below are not built again on every render
    const commandsRef = useRef<SearchCommands>(options)
    useEffect(() => {
        commandsRef.current = options
    })

    const sessionId = options.sessionActions.currentSessionId
    // the same query as the workspace header, so an open session is read once
    const { data: openSession } = useQuery<BackendSession | BackendSessionDetail>({
        queryKey: ['session', sessionId],
        queryFn: () => sessionAPI.getSession(sessionId as string),
        enabled: Boolean(isActive && sessionId),
        staleTime: 5000,
    })
    // the open session has more fields (the sandbox state), the list row is the newer one
    const session = useMemo<BackendSession | undefined>(() => {
        if (!sessionId) return undefined
        const full = unwrapSession(openSession)
        const row = recentSessions?.find((item) => item.id === sessionId)
        return full || row ? ({ ...full, ...row } as BackendSession) : undefined
    }, [sessionId, openSession, recentSessions])

    const { sessions: running } = useRunningSessions({ enabled: isActive })
    const runningIds = running.map((item) => item.id).join(',')
    const { data: counts } = useQuery({
        queryKey: ['sessions', 'counts'],
        queryFn: () => sessionAPI.getSessionCounts(),
        enabled: isActive,
    })
    const mergedCount = counts?.merged ?? 0

    const sessionItems = useMemo<SearchItem[]>(() => {
        if (!isAuthenticated || !sessionId) return []
        const group = 'This session' as const
        const act = () => commandsRef.current.sessionActions
        const links = session ? linksFor(session) : {}
        const list: SearchItem[] = []
        if (links.onOpenPullRequest) {
            list.push({
                id: 'session-open-pr',
                group,
                label: 'Open pull request',
                keywords: ['pr', 'github', 'review', 'merge'],
                meta: session?.prNumber ? `#${session.prNumber}` : undefined,
                external: true,
                run: links.onOpenPullRequest,
            })
        }
        list.push({
            id: 'session-changes',
            group,
            label: 'Show changes',
            keywords: ['diff', 'files', 'review', 'code'],
            run: () => requestWorkspaceTab('changes'),
        })
        if (session) {
            list.push({
                id: 'session-rename',
                group,
                label: 'Rename session',
                keywords: ['title', 'name', 'edit'],
                run: () => act().openRename(session),
            })
        }
        list.push({
            id: 'session-copy-link',
            group,
            label: 'Copy session link',
            keywords: ['url', 'share', 'clipboard'],
            flashLabel: 'Copied',
            run: () => void act().copyLink(sessionId),
        })
        if (session && canStopSession(session)) {
            list.push({
                id: 'session-stop',
                group,
                label: 'Stop session',
                keywords: ['cancel', 'end', 'pause', 'running'],
                run: () => void act().stop(sessionId),
            })
        }
        list.push(
            {
                id: 'session-terminal',
                group,
                label: 'Open terminal',
                keywords: ['shell', 'console', 'bash', 'command line'],
                typedOnly: true,
                run: () => requestWorkspaceTab('shell'),
            },
            {
                id: 'session-computer',
                group,
                label: 'Open computer',
                keywords: ['desktop', 'browser', 'screen', 'preview'],
                typedOnly: true,
                run: () => requestWorkspaceTab('desktop'),
            }
        )
        if (session && !session.isArchived) {
            list.push({
                id: session.isPinned ? 'session-unpin' : 'session-pin',
                group,
                label: session.isPinned ? 'Unpin session' : 'Pin session',
                keywords: ['favorite', 'star', 'top'],
                typedOnly: true,
                run: () => act().togglePin(session),
            })
        }
        if (links.onNewInRepo) {
            list.push({
                id: 'session-new-in-repo',
                group,
                label: 'New session in this repository',
                keywords: ['start', 'create', 'repo'],
                typedOnly: true,
                run: links.onNewInRepo,
            })
        }
        if (session) {
            list.push({
                id: 'session-insights',
                group,
                label: 'Session insights',
                keywords: ['stats', 'cost', 'tokens', 'time'],
                typedOnly: true,
                run: () => act().openDialog('insights', sessionId, session),
            })
        }
        const isArchived = Boolean(session?.isArchived)
        list.push({
            id: 'session-archive',
            group,
            label: isArchived ? 'Unarchive this session' : 'Archive this session',
            keywords: ['archive', 'hide', 'session'],
            // an archive asks first, like the session menus; an unarchive does not
            run: () => act().toggleArchive(session ?? ({ id: sessionId } as BackendSession), 0),
        })
        return list
    }, [isAuthenticated, sessionId, session, linksFor])

    const hasSidebarToggle = Boolean(options.onToggleSidebar)
    const actions = useMemo<SearchItem[]>(() => {
        const group = 'Actions' as const
        const list: SearchItem[] = [
            {
                id: 'action-new-session',
                group,
                label: 'New session',
                keywords: ['home', 'start', 'create', 'chat', 'prompt'],
                run: () => commandsRef.current.startNewSession(),
            },
        ]
        if (isAuthenticated) {
            list.push(
                {
                    id: 'action-inbox',
                    group,
                    label: 'Open inbox',
                    keywords: ['notifications', 'mentions', 'messages', 'unread'],
                    run: () => {
                        if (isMobile) useAppStore.getState().openMobileSheet('inbox')
                        else window.dispatchEvent(new CustomEvent(OPEN_INBOX_EVENT))
                    },
                },
                {
                    id: 'action-add-credits',
                    group,
                    label: 'Add credits',
                    keywords: ['buy', 'top up', 'payment', 'balance', 'billing', 'wallet'],
                    run: () => commandsRef.current.onAddCredits(),
                },
                {
                    id: 'action-add-key',
                    group,
                    label: 'Add API key',
                    keywords: ['byok', 'provider', 'openai', 'anthropic', 'own key', 'model'],
                    // only saves the key: the model of the prompt box stays as picked
                    run: () => useAddKeyDialog.getState().show({ switchOnSave: false }),
                }
            )
        }
        if (hasSidebarToggle) {
            list.push({
                id: 'action-sidebar',
                group,
                // the words of the sidebar button and its tooltip
                label: isSidebarCollapsed ? 'Open sidebar' : 'Close sidebar',
                keywords: ['sidebar', 'toggle', 'hide', 'show', 'collapse', 'expand'],
                run: () => commandsRef.current.onToggleSidebar?.(),
            })
        }
        // phones have no keyboard shortcuts
        if (isAuthenticated && !isMobile) {
            list.push({
                id: 'action-shortcuts',
                group,
                label: 'Keyboard shortcuts',
                keywords: ['keys', 'keybindings', 'hotkeys', 'help'],
                run: () => window.dispatchEvent(new CustomEvent(OPEN_SHORTCUTS_EVENT)),
            })
        }
        list.push({
            id: 'action-copy-cli',
            group,
            label: 'Copy CLI install command',
            keywords: ['cli', 'npm', 'install', 'terminal'],
            flashLabel: 'Copied',
            run: () => {
                navigator.clipboard?.writeText(CLI_INSTALL_COMMAND).catch((err) => {
                    console.error('Failed to copy the CLI install command:', err)
                })
            },
        })
        if (isAuthenticated) {
            list.push({
                id: 'action-feedback',
                group,
                label: 'Give feedback',
                keywords: ['send feedback', 'bug', 'report', 'idea', 'contact', 'support'],
                typedOnly: true,
                run: () => commandsRef.current.onFeedback(),
            })
            const ids = runningIds ? runningIds.split(',') : []
            if (ids.length > 0) {
                list.push({
                    id: 'action-stop-running',
                    group,
                    label: 'Stop running sessions',
                    keywords: ['cancel', 'end', 'all'],
                    meta: String(ids.length),
                    confirmLabel: `Stop ${ids.length} ${ids.length === 1 ? 'session' : 'sessions'}?`,
                    typedOnly: true,
                    run: () => void commandsRef.current.sessionActions.stopMany(ids),
                })
            }
            if (mergedCount > 0) {
                list.push({
                    id: 'action-archive-merged',
                    group,
                    label: 'Archive merged sessions',
                    keywords: ['clean up', 'pull requests', 'done'],
                    meta: String(mergedCount),
                    typedOnly: true,
                    run: () => void commandsRef.current.sessionActions.archiveMerged(),
                })
            }
        }
        return list
    }, [isAuthenticated, isMobile, hasSidebarToggle, isSidebarCollapsed, runningIds, mergedCount])

    const navigation = useMemo<SearchItem[]>(() => {
        const group = 'Navigation' as const
        const docsHref = `${getWebUrl()}/docs`
        const changelogHref = `${docsHref}/changelog`
        const list: SearchItem[] = []
        if (isAuthenticated) {
            const page = (
                id: string,
                label: string,
                path: string,
                keywords: string[]
            ): SearchItem => ({
                id,
                group,
                label,
                keywords,
                href: `${window.location.origin}${path}`,
                run: () => navigate(path),
            })
            list.push(
                {
                    ...page('nav-home', 'Home', '/', ['start', 'main']),
                    run: () => {
                        const { onHome } = commandsRef.current
                        if (onHome) onHome()
                        else navigate('/')
                    },
                },
                page('nav-sessions', 'Sessions', '/sessions', [
                    'all sessions',
                    'history',
                    'projects',
                    'threads',
                    'chats',
                ]),
                page('nav-pull-requests', 'Pull requests', '/pull-requests', [
                    'prs',
                    'pr',
                    'github',
                    'review',
                    'merge',
                ]),
                {
                    ...page('nav-super-crew', 'Super Crew', '/super-crew', [
                        'agents',
                        'bots',
                        'team',
                    ]),
                    // over the page you are on, not a page of its own
                    run: openSuperCrew,
                }
            )
        }
        list.push(
            {
                id: 'nav-docs',
                group,
                label: 'Documentation',
                keywords: ['docs', 'help', 'guide', 'manual', 'reference'],
                href: docsHref,
                external: true,
                run: () => window.open(docsHref, '_blank', 'noopener,noreferrer'),
            },
            {
                id: 'nav-changelog',
                group,
                label: 'Changelog',
                keywords: ['updates', 'releases', 'whats new', 'version'],
                href: changelogHref,
                external: true,
                typedOnly: true,
                run: () => window.open(changelogHref, '_blank', 'noopener,noreferrer'),
            }
        )
        return list
    }, [isAuthenticated, navigate])

    return { sessionItems, actions, navigation }
}
