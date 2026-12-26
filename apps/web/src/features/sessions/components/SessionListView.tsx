import React from 'react'

import {
    ListEmptyState,
    ListErrorState,
    ListRowsSkeleton,
    ListSearchInput,
    ListSwitch,
    ListToolbar,
    listActionButtonClass,
    listRowEdgeClass,
} from './ListParts'
import { SessionListRow } from './SessionListRow'
import { SessionListSkeleton } from './SessionListSkeleton'
import { SessionsViewMenu } from './SessionsViewMenu'

import type { OpenSessionDialog } from '@/features/sessions/hooks/useCopySessionLink'
import type { SessionsView } from '@/features/sessions/lib/sessionsView'

import {
    pageSubtitleClass,
    pageTitleClass,
    sectionSpaceClass,
} from '@/features/profile/components/settingsStyles'
import { useSessionPrefetch } from '@/features/sessions/hooks/useSessionPrefetch'
import { ErrorAlert } from '@/shared/components/ui/ErrorAlert'
import { cn } from '@/shared/lib/utils'

type RowAction = (session: any, event?: React.MouseEvent) => void

interface SessionListViewProps {
    projects: any[]
    onOpenProject: (projectId: string) => void
    isInitialLoading: boolean
    /** a sort, filter or search is loading: the rows on screen are the old ones */
    isRefreshing?: boolean
    /** the list itself could not load */
    errorMessage: string | null
    onRetry?: () => void
    /** a rename, archive or delete failed */
    actionError: string | null
    menuOpenId: string | null
    onToggleMenu: (id: string, event: React.MouseEvent) => void
    onCloseMenu: () => void
    onToggleArchiveFromMenu: RowAction
    /** after an archive: "Archived · Undo" at this place in the list for a few seconds */
    archivedUndo?: { index: number; onUndo: () => void } | null
    onTogglePinFromMenu?: RowAction
    onOpenRename: RowAction
    onOpenDelete: RowAction
    onOpenTags: RowAction
    searchQuery: string
    onSearchChange: (query: string) => void
    /** the sort and the filters of the sort and filter menu */
    view: SessionsView
    onViewChange: (next: Partial<SessionsView>) => void
    /** values for the Repository and Tag lists in the menu. empty hides the row */
    repoOptions?: string[]
    tagOptions?: string[]
    /** a menu filter or Running is on */
    filtersOn?: boolean
    onClearFilters?: () => void
    /** set when every session is archived: the empty list then offers the archived view */
    onShowArchived?: () => void
    hasUnfilteredProjects: boolean
    /** the next page loads: two loading rows under the last row (review M1) */
    isLoadingMore?: boolean
    statusFilter?: 'all' | 'running'
    onStatusFilterChange?: (filter: 'all' | 'running') => void
    runningCount?: number
    onStopSession?: (id: string, event?: React.MouseEvent) => void
    onOpenDialog?: OpenSessionDialog
}

/** where an archived row was, for a few seconds (A1). the same words as the sidebar */
export const ArchivedUndoLine: React.FC<{ onUndo: () => void }> = ({ onUndo }) => (
    <div
        role="status"
        className={cn(
            'flex items-center justify-between rounded-lg px-2.5 py-3 text-[13px] text-[#8F8E8D]',
            listRowEdgeClass
        )}
    >
        Archived
        <button
            type="button"
            onClick={onUndo}
            className="font-medium text-[#E8E8E8] hover:text-white cursor-pointer"
        >
            Undo
        </button>
    </div>
)

export const SessionListView: React.FC<SessionListViewProps> = ({
    projects: sessions,
    onOpenProject,
    isInitialLoading,
    isRefreshing = false,
    errorMessage,
    onRetry,
    actionError,
    menuOpenId,
    onToggleMenu,
    onCloseMenu,
    onToggleArchiveFromMenu,
    archivedUndo = null,
    onTogglePinFromMenu,
    onOpenRename,
    onOpenDelete,
    onOpenTags,
    searchQuery,
    onSearchChange,
    view,
    onViewChange,
    repoOptions = [],
    tagOptions = [],
    filtersOn = false,
    onClearFilters,
    onShowArchived,
    hasUnfilteredProjects: hasUnfilteredSessions,
    isLoadingMore = false,
    statusFilter,
    onStatusFilterChange,
    runningCount,
    onStopSession,
    onOpenDialog,
}) => {
    // P1: a hovered, focused or pressed row reads its session before the click
    const prefetch = useSessionPrefetch()
    // the undo line keeps the list on screen when the archived row was the last one
    const hasSessions = sessions.length > 0 || Boolean(archivedUndo)
    // a load error with nothing to show replaces the list; other errors stay in the header
    const showLoadError = Boolean(errorMessage) && !hasSessions && !isInitialLoading
    const headerError = actionError ?? (showLoadError ? null : errorMessage)
    // review M7: only Running is on, with no search: the words of the sidebar menu
    const isRunningOnly =
        statusFilter === 'running' &&
        !searchQuery.trim() &&
        !view.hasPr &&
        !view.needsAnswer &&
        !view.archived &&
        !view.repo &&
        !view.tag
    // A7: the rows fade in when they take the place of the loading rows. rows that are
    // there when the page opens do not fade
    const [sawLoading, setSawLoading] = React.useState(isInitialLoading)
    if (isInitialLoading && !sawLoading) setSawLoading(true)

    return (
        <>
            <div className={cn('flex items-start justify-between gap-4', sectionSpaceClass)}>
                <div className="flex flex-col">
                    <h1 className={pageTitleClass}>Sessions</h1>
                    <p className={pageSubtitleClass}>Manage and view all your sessions.</p>
                </div>
                {headerError && (
                    <div className="mt-1 flex justify-end">
                        <ErrorAlert message={headerError} />
                    </div>
                )}
            </div>

            <ListToolbar
                search={
                    <ListSearchInput
                        value={searchQuery}
                        onChange={onSearchChange}
                        placeholder="Search sessions"
                    />
                }
            >
                {onStatusFilterChange && (
                    <ListSwitch
                        onLabel="Running"
                        isOn={statusFilter === 'running'}
                        onChange={(isOn) => onStatusFilterChange(isOn ? 'running' : 'all')}
                        count={runningCount}
                    />
                )}

                <div className="flex-1" />

                <SessionsViewMenu
                    view={view}
                    onChange={onViewChange}
                    repos={repoOptions}
                    tags={tagOptions}
                />
            </ListToolbar>

            {isInitialLoading ? (
                <SessionListSkeleton />
            ) : showLoadError ? (
                <ListErrorState message="Could not load sessions" onRetry={() => onRetry?.()} />
            ) : !hasUnfilteredSessions && !archivedUndo ? (
                <ListEmptyState title="No sessions yet">
                    {onShowArchived && (
                        <button
                            type="button"
                            onClick={onShowArchived}
                            className={listActionButtonClass}
                        >
                            Show archived
                        </button>
                    )}
                </ListEmptyState>
            ) : !hasSessions ? (
                <ListEmptyState
                    art="noResults"
                    title={isRunningOnly ? 'No running sessions' : 'No sessions match'}
                >
                    {filtersOn && onClearFilters && (
                        <button
                            type="button"
                            onClick={onClearFilters}
                            className={listActionButtonClass}
                        >
                            {isRunningOnly ? 'Show all' : 'Clear filters'}
                        </button>
                    )}
                </ListEmptyState>
            ) : (
                <div
                    {...prefetch}
                    aria-busy={isRefreshing || undefined}
                    className={cn(
                        'flex flex-col gap-1 pb-4 transition-opacity',
                        sawLoading && 'animate-rows-in',
                        // dims only when the rows take a moment, so a quick switch shows no change
                        isRefreshing
                            ? 'opacity-50 duration-200 delay-200'
                            : 'opacity-100 duration-150'
                    )}
                >
                    {sessions.map((session, index) => (
                        <React.Fragment key={session.id}>
                            {archivedUndo?.index === index && (
                                <ArchivedUndoLine onUndo={archivedUndo.onUndo} />
                            )}
                            <SessionListRow
                                project={session}
                                isMenuOpen={menuOpenId === session.id}
                                onOpenProject={onOpenProject}
                                onToggleMenu={onToggleMenu}
                                onCloseMenu={onCloseMenu}
                                onToggleArchiveFromMenu={onToggleArchiveFromMenu}
                                onTogglePinFromMenu={onTogglePinFromMenu}
                                onOpenRename={onOpenRename}
                                onOpenDelete={onOpenDelete}
                                onOpenTags={onOpenTags}
                                onStopSession={onStopSession}
                                onOpenDialog={onOpenDialog}
                                timeField={view.sort === 'updated' ? 'updated' : 'created'}
                                dimArchived={!view.archived}
                            />
                        </React.Fragment>
                    ))}
                    {archivedUndo && archivedUndo.index >= sessions.length && (
                        <ArchivedUndoLine onUndo={archivedUndo.onUndo} />
                    )}
                    {isLoadingMore && <ListRowsSkeleton rows={2} more />}
                </div>
            )}
        </>
    )
}
