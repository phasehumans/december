import { useQuery } from '@tanstack/react-query'
import React from 'react'
import { useNavigate } from 'react-router-dom'

import type { BackendSession } from '@/features/sessions/api/session'

import { useAppStore } from '@/app/store'
import { requestWorkspaceTab } from '@/features/preview/lib/workspaceTabRequest'
import {
    PULL_REQUEST_STATE_CLASS,
    PULL_REQUEST_STATE_LABELS,
    toPullRequestRows,
} from '@/features/pullrequests/lib/pullRequests'
import { sessionAPI } from '@/features/sessions/api/session'
import { RunStatus } from '@/features/sessions/components/ListParts'
import {
    sessionPrefetchAttrs,
    useSessionPrefetch,
} from '@/features/sessions/hooks/useSessionPrefetch'
import {
    RUNNING_SESSIONS_FILTERS,
    useSessionCounts,
    useSessions,
} from '@/features/sessions/hooks/useSessions'
import { isSessionWorking, sessionRunState } from '@/features/sessions/lib/runState'
import { CrewBench } from '@/features/supercrew/components/intro/CrewTable'
import { JoinWaitlistButton, WaitlistTag } from '@/features/supercrew/components/WaitlistParts'
import { SUPER_CREW_LINE, SUPER_CREW_LINE_SHORT } from '@/features/supercrew/lib/copy'
import { openSuperCrew } from '@/features/supercrew/lib/open'
import { loadCrewArt } from '@/features/supercrew/office/crewArt'
import { Icons } from '@/shared/components/ui/Icons'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { SlidingMark, useSlidingMark } from '@/shared/components/ui/SlidingMark'
import { formatRelativeTime } from '@/shared/lib/relativeTime'
import { isSkeletonPreviewActive } from '@/shared/lib/skeletonPreview'
import { readIsPhone, useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// the tabs under the Home prompt box: Recent, Pull requests, Super Crew.
// Recent: sessions that need an answer, then running and starting ones, then pinned ones,
// then the newest, 5 rows. Pull requests: open and draft ones only, 5 rows. "View all"
// opens the full page (right of the tabs, or a row under the list on phones).

type HomeTab = 'recent' | 'pull-requests' | 'super-crew'

const TABS: { id: HomeTab; label: string }[] = [
    { id: 'recent', label: 'Recent' },
    { id: 'pull-requests', label: 'Pull requests' },
    { id: 'super-crew', label: 'Super Crew' },
]
const ROW_LIMIT = 5

// the crew picture starts loading with the page, not when the Super Crew card first draws
loadCrewArt()

// the same filters as the default sidebar Recent list and its running list, so on desktop
// the two share one request each
const RECENT_FILTERS = {
    type: 'WEB',
    isArchived: false,
    sortBy: 'updatedAt',
    sortOrder: 'desc',
    pinnedFirst: true,
    limit: 20,
} as const
const NEEDS_ANSWER_FILTERS = {
    type: 'WEB',
    isArchived: false,
    needsAnswer: true,
    sortBy: 'updatedAt',
    sortOrder: 'desc',
    limit: ROW_LIMIT,
} as const
const OPEN_PULL_REQUESTS = {
    state: 'open,draft',
    sortBy: 'prUpdatedAt',
    sortOrder: 'desc',
    limit: ROW_LIMIT,
} as const

// each visit opens on the same tab: Super Crew on phones, Recent on other widths. the tab
// picked last is not remembered
const readStartTab = (): HomeTab => (readIsPhone() ? 'super-crew' : 'recent')

/** 0 needs an answer, 1 runs or starts, 2 pinned, 3 the rest (the R1 rule) */
const rankOf = (session: BackendSession) => {
    const state = sessionRunState(session)
    if (state === 'needs-answer') return 0
    if (state === 'running' || state === 'starting') return 1
    return session.isPinned || session.pinnedAt ? 2 : 3
}

/**
 * the Recent rows: the lists in the order given, each session once, archived and search
 * sessions left out, then a stable sort by rank so each group keeps its list order
 */
export const homeRecentRows = (lists: (BackendSession[] | undefined)[]): BackendSession[] => {
    const seen = new Set<string>()
    const rows: BackendSession[] = []
    for (const list of lists) {
        for (const session of list || []) {
            if (seen.has(session.id) || session.isArchived || session.type === 'SEARCH') continue
            seen.add(session.id)
            rows.push(session)
        }
    }
    return rows
        .map((session, index) => ({ session, index }))
        .sort((a, b) => rankOf(a.session) - rankOf(b.session) || a.index - b.index)
        .map(({ session }) => session)
        .slice(0, ROW_LIMIT)
}

const rowClass =
    'flex items-center justify-between gap-3 w-full min-w-0 px-1.5 py-1.5 rounded-lg text-left hover:bg-[#1C1C1C] active:bg-[#1C1C1C] transition-colors outline-none cursor-pointer focus-visible:bg-[#1C1C1C]'
const titleClass = 'truncate text-[12.5px] text-[#EDEDED] tracking-tight'
const metaClass = 'shrink-0 whitespace-nowrap text-[11.5px] text-[#8F8E8D]'
const emptyClass = 'px-1.5 py-3 text-[12.5px] text-[#8F8E8D]'

const LoadingRows: React.FC = () => (
    <div aria-busy="true">
        {[46, 62, 38, 54, 44].map((width) => (
            <div key={width} className="flex items-center justify-between gap-3 px-1.5 py-[9px]">
                <Skeleton
                    className="h-2.5 bg-white/[0.05] rounded"
                    style={{ width: `${width}%` }}
                />
                <Skeleton className="h-2.5 w-12 bg-white/[0.03] rounded" />
            </div>
        ))}
    </div>
)

const LoadError: React.FC<{ what: string; onRetry: () => void }> = ({ what, onRetry }) => (
    <div className="flex items-center gap-2.5 px-1.5 py-3 text-[12.5px] text-[#8F8E8D]">
        <span>Could not load {what}</span>
        <button
            type="button"
            onClick={onRetry}
            className="btn-press rounded-[7px] border border-[#383735] px-2 py-0.5 text-[12px] text-[#D6D5C9] hover:bg-[#1C1C1C] transition-colors outline-none cursor-pointer focus-visible:bg-[#1C1C1C]"
        >
            Try again
        </button>
    </div>
)

interface HomeTabsProps {
    onOpenProject?: (sessionId: string) => void
}

export const HomeTabs: React.FC<HomeTabsProps> = ({ onOpenProject }) => {
    // P1: a hovered, focused or pressed row reads its session before the click
    const prefetch = useSessionPrefetch()
    const navigate = useNavigate()
    const isAuthenticated = useAppStore((state) => state.isAuthenticated)
    const [tab, setTab] = React.useState<HomeTab>(readStartTab)
    const isPhone = useIsPhone()

    // A5: the grey mark slides to the chosen tab, and the content of a tab that was just
    // chosen fades in. the content of the first tab on the page does not fade
    const tabRowRef = React.useRef<HTMLDivElement | null>(null)
    const tabMark = useSlidingMark(tabRowRef)
    const [hasSwitched, setHasSwitched] = React.useState(false)
    const selectTab = (next: HomeTab) => {
        if (next !== tab) setHasSwitched(true)
        setTab(next)
    }

    // Recent: three short lists, merged. each reads again every 5 s while a row works
    const recentQuery = useSessions(RECENT_FILTERS, { refreshWhileWorking: true })
    // the same request as the Sessions nav dot and the Recent Running count (R6). a session
    // whose computer is only on keeps its place by time, so it is not added from here
    const runningQuery = useSessions(RUNNING_SESSIONS_FILTERS, { refreshWhileWorking: true })
    const needsAnswerQuery = useSessions(NEEDS_ANSWER_FILTERS, { refreshWhileWorking: true })
    const recent = React.useMemo(
        () =>
            homeRecentRows([
                needsAnswerQuery.data?.sessions,
                runningQuery.data?.sessions?.filter(isSessionWorking),
                recentQuery.data?.sessions,
            ]),
        [needsAnswerQuery.data?.sessions, runningQuery.data?.sessions, recentQuery.data?.sessions]
    )
    const retryRecent = () => {
        void recentQuery.refetch()
        void runningQuery.refetch()
        void needsAnswerQuery.refetch()
    }

    // Pull requests: open and draft only, read when the tab is open. under ['sessions'],
    // so every list write reads them again
    const isPullRequestsTab = tab === 'pull-requests'
    const openPullRequestsQuery = useQuery({
        queryKey: ['sessions', 'pull-requests', 'home', OPEN_PULL_REQUESTS],
        queryFn: () => sessionAPI.getPullRequests(OPEN_PULL_REQUESTS),
        enabled: isAuthenticated && isPullRequestsTab,
    })
    const pullRequests = React.useMemo(
        () => toPullRequestRows(openPullRequestsQuery.data?.pullRequests || []),
        [openPullRequestsQuery.data?.pullRequests]
    )
    // nothing open: one row of any state tells "No open pull requests" from "none yet"
    const hasNoOpen = Boolean(openPullRequestsQuery.data) && pullRequests.length === 0
    const anyPullRequestQuery = useQuery({
        queryKey: ['sessions', 'pull-requests', 'home', { limit: 1 }],
        queryFn: () => sessionAPI.getPullRequests({ limit: 1 }),
        enabled: isAuthenticated && isPullRequestsTab && hasNoOpen,
    })
    const hasAnyPullRequest = (anyPullRequestQuery.data?.pagination.total ?? 0) > 0
    const retryPullRequests = () => {
        void openPullRequestsQuery.refetch()
        if (hasNoOpen) void anyPullRequestQuery.refetch()
    }

    // grey counts beside the tab names: over every session, not only the rows shown
    const { data: counts } = useSessionCounts()
    const countOf: Partial<Record<HomeTab, number>> = {
        recent: counts?.needsYou ?? 0,
        'pull-requests': counts?.openPullRequests ?? 0,
    }

    const preview = isSkeletonPreviewActive()
    const isRecentLoading =
        preview ||
        (recent.length === 0 &&
            (recentQuery.isLoading || runningQuery.isLoading || needsAnswerQuery.isLoading))
    const isRecentError = !isRecentLoading && recentQuery.isError && recent.length === 0
    const isPullRequestsLoading =
        preview || openPullRequestsQuery.isLoading || (hasNoOpen && anyPullRequestQuery.isLoading)
    const isPullRequestsError =
        !isPullRequestsLoading &&
        (openPullRequestsQuery.isError || (hasNoOpen && anyPullRequestQuery.isError))

    const viewAllPath =
        tab === 'recent' && !isRecentLoading && recent.length > 0
            ? '/sessions'
            : isPullRequestsTab &&
                !isPullRequestsLoading &&
                !isPullRequestsError &&
                (pullRequests.length > 0 || hasAnyPullRequest)
              ? '/pull-requests'
              : null

    return (
        <div data-testid="home-tabs" className="mt-[18px] px-1.5 font-sans">
            <div className="mb-1.5 flex items-center justify-between gap-2">
                <div
                    ref={tabRowRef}
                    role="tablist"
                    // A25: the 7px above and under the tabs are inside the scrolling row (a
                    // row that scrolls cuts the tap area of its tabs); the layout is the same.
                    // z-[1]: the area stays over the content under the tabs
                    className="relative z-[1] flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar [scrollbar-width:none] select-none py-[7px] -my-[7px]"
                >
                    <SlidingMark {...tabMark} className="rounded-lg bg-[#262626]" />
                    {TABS.map((item) => {
                        const count = countOf[item.id] ?? 0
                        return (
                            <button
                                key={item.id}
                                type="button"
                                role="tab"
                                aria-selected={tab === item.id}
                                data-mark-on={tab === item.id ? '' : undefined}
                                onClick={() => selectTab(item.id)}
                                className={cn(
                                    // A25: 26px tall to look at, 40px to tap on a touch screen
                                    'relative tap-area [--tap:7px] [--tap-l:2px] [--tap-r:2px] flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium rounded-lg transition-colors outline-none cursor-pointer whitespace-nowrap',
                                    tab === item.id
                                        ? cn('text-white', !tabMark.mark && 'bg-[#262626]')
                                        : 'text-[#8F8E8D] hover:text-[#D6D5C9]'
                                )}
                            >
                                <span>{item.label}</span>
                                {count > 0 && (
                                    <span
                                        data-testid={`home-tab-count-${item.id}`}
                                        className="font-normal tabular-nums text-[#8F8E8D]"
                                    >
                                        {count}
                                    </span>
                                )}
                                {/* phones: no waitlist tag on the tab */}
                                {item.id === 'super-crew' && !isPhone && <WaitlistTag />}
                            </button>
                        )
                    })}
                </div>
                {viewAllPath && (
                    <button
                        type="button"
                        onClick={() => navigate(viewAllPath)}
                        className="hidden sm:block shrink-0 pr-1.5 text-[12px] font-medium text-[#8F8E8D] hover:text-[#D6D5C9] transition-colors outline-none cursor-pointer"
                    >
                        View all
                    </button>
                )}
            </div>

            <div
                key={tab}
                role="tabpanel"
                className={hasSwitched ? 'animate-tab-in' : undefined}
                {...prefetch}
            >
                {tab === 'recent' &&
                    (isRecentLoading ? (
                        <LoadingRows />
                    ) : isRecentError ? (
                        <LoadError what="sessions" onRetry={retryRecent} />
                    ) : recent.length === 0 ? (
                        <div className={emptyClass}>No sessions yet</div>
                    ) : (
                        recent.map((session) => (
                            <button
                                key={session.id}
                                type="button"
                                {...sessionPrefetchAttrs(session.id, session)}
                                onClick={() => onOpenProject?.(session.id)}
                                className={rowClass}
                            >
                                {/* the pin sits after the title (P3-B), so it shows while the
                                    session runs or needs an answer too */}
                                <span className="flex min-w-0 items-center gap-1">
                                    <span className={titleClass}>
                                        {session.title || session.projectName || 'Untitled session'}
                                    </span>
                                    {(session.isPinned || session.pinnedAt) && (
                                        <Icons.Pin
                                            aria-label="Pinned"
                                            className="h-3 w-3 shrink-0 text-[#8F8E8D]"
                                        />
                                    )}
                                </span>
                                {sessionRunState(session) ? (
                                    // Needs answer, Running, Starting or Computer on
                                    <RunStatus
                                        vmStatus={session.vmStatus}
                                        needsAnswer={session.needsAnswer}
                                        sandboxStatus={session.sandboxStatus}
                                        className={metaClass}
                                    />
                                ) : (
                                    <span className={metaClass}>
                                        {session.prNumber ? `PR #${session.prNumber} · ` : ''}
                                        {formatRelativeTime(session.updatedAt)}
                                    </span>
                                )}
                            </button>
                        ))
                    ))}

                {isPullRequestsTab &&
                    (isPullRequestsLoading ? (
                        <LoadingRows />
                    ) : isPullRequestsError ? (
                        <LoadError what="pull requests" onRetry={retryPullRequests} />
                    ) : pullRequests.length === 0 ? (
                        <div className={emptyClass}>
                            {hasAnyPullRequest ? 'No open pull requests' : 'No pull requests yet'}
                        </div>
                    ) : (
                        pullRequests.map((row) => (
                            <button
                                key={row.sessionId}
                                type="button"
                                {...sessionPrefetchAttrs(row.sessionId)}
                                onClick={() => {
                                    // the session opens on its pull request view
                                    requestWorkspaceTab('pull_requests')
                                    onOpenProject?.(row.sessionId)
                                }}
                                className={rowClass}
                            >
                                <span className={titleClass}>{row.title}</span>
                                <span className={metaClass}>
                                    {row.repo ? `${row.repo} ` : ''}#{row.number} ·{' '}
                                    <span className={PULL_REQUEST_STATE_CLASS[row.state]}>
                                        {PULL_REQUEST_STATE_LABELS[row.state]}
                                    </span>
                                </span>
                            </button>
                        ))
                    ))}

                {viewAllPath && (
                    // phones: View all is a row under the list, the tabs row has no room
                    <button
                        type="button"
                        onClick={() => navigate(viewAllPath)}
                        className="sm:hidden w-full px-1.5 py-1.5 text-left text-[12px] font-medium text-[#8F8E8D] hover:text-[#D6D5C9] transition-colors outline-none cursor-pointer"
                    >
                        View all
                    </button>
                )}

                {tab === 'super-crew' && (
                    // the horizontal strip: name and one line, and the crew at their table on the
                    // right (phones: under the text). the whole card opens Super Crew
                    <div
                        className={cn(
                            'relative mt-0.5 flex overflow-hidden rounded-2xl border border-[#2A2928] bg-[#1E1E1E] transition-colors hover:bg-[#212121] active:bg-[#212121]',
                            isPhone ? 'flex-col' : 'items-stretch'
                        )}
                    >
                        <div
                            className={cn(
                                'min-w-0 flex-1',
                                isPhone
                                    ? 'flex flex-col gap-1 px-3 py-2.5'
                                    : 'flex min-h-[92px] flex-col justify-center gap-1 px-3.5 py-3'
                            )}
                        >
                            <div className="flex items-center gap-[7px] min-w-0">
                                {/* E3-A: the page (phones: the sheet, R1-A). after: it covers the card */}
                                <button
                                    type="button"
                                    onClick={openSuperCrew}
                                    className="flex items-center gap-[7px] min-w-0 rounded-[6px] text-[#EDEDED] cursor-pointer outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-1 focus-visible:after:ring-inset focus-visible:after:ring-[#87b2f4]"
                                >
                                    <span className="text-[12.5px] font-medium truncate">
                                        Super Crew
                                    </span>
                                </button>
                                {/* W-C: the card joins in one tap; phones show no waitlist part */}
                                {!isPhone &&
                                    (isAuthenticated ? <JoinWaitlistButton /> : <WaitlistTag />)}
                            </div>
                            <p
                                className={cn(
                                    'text-[12px] leading-[1.45] text-[#8F8E8D]',
                                    isPhone && 'truncate'
                                )}
                            >
                                {isPhone ? SUPER_CREW_LINE_SHORT : SUPER_CREW_LINE}
                            </p>
                        </div>
                        <CrewBench
                            small={isPhone}
                            className={
                                isPhone ? 'mx-3 mt-1' : 'mr-3.5 w-[356px] max-w-[58%] self-end'
                            }
                        />
                    </div>
                )}
            </div>
        </div>
    )
}
