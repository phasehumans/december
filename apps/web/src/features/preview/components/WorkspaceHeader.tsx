import { useQueryClient } from '@tanstack/react-query'
import React, { useState } from 'react'

import { HeaderPinButton } from './HeaderPinButton'
import { WorkspaceHeaderActions } from './WorkspaceHeaderActions'
import { WorkspaceRepoChip } from './WorkspaceRepoChip'

import type { WorkspaceHeaderProps } from '@/features/preview/types'

import { useAppStore } from '@/app/store'
import { sessionAPI } from '@/features/sessions/api/session'
import { SessionTagsModal } from '@/features/sessions/components/SessionTagsModal'
import { getErrorMessage } from '@/features/sessions/hooks/useSessionListMutations'
import { ErrorAlert } from '@/shared/components/ui/ErrorAlert'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { useTimedMessage } from '@/shared/lib/useTimedMessage'

export const WorkspaceHeader: React.FC<WorkspaceHeaderProps> = ({
    isSidebarCollapsed,
    onToggleSidebar,
    isPreviewCollapsed,
    onTogglePreview,
    projectName,
    projectId,
    versions,
    activeVersionId,
    isVersionLoading,
    onSelectVersion,
    sessionTag,
    onUnpin,
}) => {
    const queryClient = useQueryClient()
    const [isEditingTitle, setIsEditingTitle] = useState(false)
    const [titleInput, setTitleInput] = useState('')
    const [isTagModalOpen, setIsTagModalOpen] = useState(false)
    const [isUpdatingTag, setIsUpdatingTag] = useState(false)
    // review R2: a failed rename or tag save says so, with the line of the Sessions list
    const [actionError, setActionError] = useTimedMessage()

    const currentTitle = projectName || 'New session'

    const startEditingTitle = () => {
        setTitleInput(projectName || 'New session')
        setIsEditingTitle(true)
    }

    const handleSaveTitle = async () => {
        const trimmed = titleInput.trim()
        setIsEditingTitle(false)
        if (!trimmed || trimmed === projectName || !projectId) return

        // 1. Optimistically update store & cache for instant reflection
        useAppStore.getState().setActiveProjectName(trimmed)

        queryClient.setQueryData(['session', projectId], (old: any) =>
            old ? { ...old, title: trimmed } : { id: projectId, title: trimmed }
        )
        queryClient.setQueriesData({ queryKey: ['sessions'] }, (old: any) => {
            if (!old) return old
            if (Array.isArray(old)) {
                return old.map((s) => (s && s.id === projectId ? { ...s, title: trimmed } : s))
            }
            if (Array.isArray(old.sessions)) {
                return {
                    ...old,
                    sessions: old.sessions.map((s: any) =>
                        s && s.id === projectId ? { ...s, title: trimmed } : s
                    ),
                }
            }
            return old
        })

        try {
            await sessionAPI.renameSession(projectId, trimmed)
        } catch (error) {
            console.error('Failed to rename session', error)
            // the old title comes back: the store has no fresh value of its own to read
            useAppStore.getState().setActiveProjectName(projectName ?? null)
            setActionError(getErrorMessage(error, 'Could not rename the session'))
        } finally {
            queryClient.invalidateQueries({ queryKey: ['session', projectId] })
            queryClient.invalidateQueries({ queryKey: ['sessions'] })
        }
    }

    const handleSaveTag = async (tags: string[]) => {
        if (!projectId) return
        setIsUpdatingTag(true)

        // Optimistically update React Query cache immediately
        queryClient.setQueryData(['session', projectId], (old: any) =>
            old ? { ...old, tags } : { id: projectId, tags }
        )
        queryClient.setQueriesData({ queryKey: ['sessions'] }, (old: any) => {
            if (!old) return old
            if (Array.isArray(old)) {
                return old.map((s) => (s && s.id === projectId ? { ...s, tags } : s))
            }
            if (Array.isArray(old.sessions)) {
                return {
                    ...old,
                    sessions: old.sessions.map((s: any) =>
                        s && s.id === projectId ? { ...s, tags } : s
                    ),
                }
            }
            return old
        })
        setIsTagModalOpen(false)

        try {
            await sessionAPI.updateSessionTags(projectId, tags)
        } catch (error) {
            console.error('Failed to update session tags', error)
            setActionError(getErrorMessage(error, 'Could not update the tags'))
        } finally {
            setIsUpdatingTag(false)
            queryClient.invalidateQueries({ queryKey: ['session', projectId] })
            queryClient.invalidateQueries({ queryKey: ['sessions'] })
        }
    }

    return (
        <header className="h-11 flex items-center justify-between pl-3.5 pr-2 bg-[#141414] shrink-0 z-[45] gap-3 w-full">
            <div className="flex items-center gap-2 min-w-0">
                {isEditingTitle ? (
                    <input
                        type="text"
                        autoFocus
                        value={titleInput}
                        onChange={(e) => setTitleInput(e.target.value)}
                        onFocus={(e) => e.target.select()}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveTitle()
                            if (e.key === 'Escape') setIsEditingTitle(false)
                        }}
                        onBlur={handleSaveTitle}
                        className="text-[13px] font-normal text-white bg-[#141414] border border-[#383736] rounded-md px-2 py-0.5 outline-none [field-sizing:content] min-w-[120px] max-w-[280px] sm:max-w-[400px] selection:bg-[#383736] selection:text-white"
                    />
                ) : (
                    // min-w-0: a long title shrinks and ends with "…"; the tag, the repo
                    // chip and the ⋯ menu after it keep their width
                    <Tooltip
                        content="Double-click to rename"
                        position="bottom"
                        align="start"
                        className="min-w-0"
                    >
                        <span
                            onDoubleClick={startEditingTitle}
                            className="text-[13px] font-normal text-[#D6D5D4] hover:text-white hover:bg-[#242323] active:bg-[#242323] px-2 py-1 rounded-md transition-colors cursor-pointer truncate max-w-[280px] sm:max-w-[400px] tracking-tight select-none block"
                        >
                            {currentTitle}
                        </span>
                    </Tooltip>
                )}

                {/* after the title, before the tag (P3-B, P5-A) */}
                {onUnpin && !isEditingTitle && (
                    <span className="-ml-1.5 flex shrink-0">
                        <HeaderPinButton onUnpin={onUnpin} />
                    </span>
                )}

                {sessionTag ? (
                    <Tooltip content="Double-click to edit tag" position="bottom">
                        <span
                            onDoubleClick={() => setIsTagModalOpen(true)}
                            className="px-2 py-0.5 rounded-md text-[11px] font-mono font-medium text-[#949494] bg-[#262626] border-none shrink-0 select-none cursor-pointer hover:text-white hover:bg-[#303030] active:bg-[#303030] transition-colors"
                        >
                            {sessionTag}
                        </span>
                    </Tooltip>
                ) : (
                    <Tooltip content="Add tag" position="bottom">
                        <button
                            type="button"
                            onClick={() => setIsTagModalOpen(true)}
                            className="text-[11px] font-mono font-medium text-[#7B7A79] hover:text-[#949494] hover:bg-[#242323] active:bg-[#242323] px-1.5 py-0.5 rounded-md transition-colors cursor-pointer"
                        >
                            + tag
                        </button>
                    </Tooltip>
                )}

                {!isEditingTitle && <WorkspaceRepoChip sessionId={projectId ?? null} />}
            </div>

            <WorkspaceHeaderActions
                projectName={projectName}
                projectId={projectId}
                versions={versions}
                activeVersionId={activeVersionId}
                isVersionLoading={isVersionLoading}
                onSelectVersion={onSelectVersion}
                isSidebarCollapsed={isSidebarCollapsed}
                onToggleSidebar={onToggleSidebar}
                isPreviewCollapsed={isPreviewCollapsed}
                onTogglePreview={onTogglePreview}
                onStartRename={startEditingTitle}
                onOpenTagsModal={() => setIsTagModalOpen(true)}
                part={isPreviewCollapsed ? undefined : 'menu'}
            />

            {/* Session Tag Management Modal */}
            <SessionTagsModal
                isOpen={isTagModalOpen}
                session={{
                    id: projectId,
                    title: projectName,
                    tags: sessionTag ? [sessionTag] : [],
                }}
                isPending={isUpdatingTag}
                onClose={() => setIsTagModalOpen(false)}
                onSave={handleSaveTag}
            />
            <ErrorAlert message={actionError} onClear={() => setActionError(null)} />
        </header>
    )
}

export const OutputHeader = WorkspaceHeader
