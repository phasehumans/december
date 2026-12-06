import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
    MoreHorizontal,
    Pencil,
    Tag,
    Archive,
    ArchiveRestore,
    Pin,
    PinOff,
    Link2,
    Check,
    GitBranchPlus,
    BarChart3,
    MessageSquare,
    Flag,
    Square,
    Trash2,
} from 'lucide-react'
import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { SessionInsightsModal } from './SessionInsightsModal'

import type { BackendProjectVersionSummary } from '@/features/sessions/api/session'

import { useAppStore } from '@/app/store'
import { useCreatePullRequest } from '@/features/preview/hooks/useCreatePullRequest'
import { offeredPushedBranch, realPullRequestOf } from '@/features/preview/lib/pullRequestState'
import { sandboxAPI } from '@/features/profile/api/sandbox'
import { ProfileFeedbackModal } from '@/features/profile/components/ProfileFeedbackModal'
import { sessionAPI } from '@/features/sessions/api/session'
import { useArchiveConfirm } from '@/features/sessions/components/SessionArchiveModal'
import { useSessionActions } from '@/features/sessions/hooks/useSessionActions'
import { useSessionLinks } from '@/features/sessions/hooks/useSessionLinks'
import { Button } from '@/shared/components/ui/Button'
import { Icons } from '@/shared/components/ui/Icons'
import { Tooltip } from '@/shared/components/ui/Tooltip'

interface WorkspaceHeaderActionsProps {
    projectName?: string | null
    projectId?: string | null
    versions?: BackendProjectVersionSummary[]
    activeVersionId?: string | null
    isVersionLoading?: boolean
    onSelectVersion?: (versionId: string) => void
    isSidebarCollapsed?: boolean
    onToggleSidebar?: () => void
    isPreviewCollapsed?: boolean
    onTogglePreview?: () => void
    onStartRename?: () => void
    onOpenTagsModal?: () => void
    /** menu: the ⋯ menu and its dialogs (over the chat). status: the PR and archive marks and
     * the panel toggle (over the workspace). both when left out */
    part?: 'menu' | 'status'
}

export const WorkspaceHeaderActions: React.FC<WorkspaceHeaderActionsProps> = ({
    projectId,
    isPreviewCollapsed,
    onTogglePreview,
    onStartRename,
    onOpenTagsModal,
    part,
}) => {
    const showMenu = part !== 'status'
    const showStatus = part !== 'menu'
    const queryClient = useQueryClient()
    const { confirmArchive, archiveModal } = useArchiveConfirm()
    const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false)
    const moreMenuRef = React.useRef<HTMLDivElement | null>(null)

    // Fetch session details for archive status and stats
    const { data: sessionData } = useQuery({
        queryKey: ['session', projectId],
        queryFn: () => (projectId ? sessionAPI.getSession(projectId) : null),
        enabled: Boolean(projectId),
        staleTime: 5000,
    })

    const isArchived = Boolean((sessionData as any)?.isArchived)
    // GET /session/:id sends the row: pinnedAt, not isPinned
    const isPinned = Boolean(sessionData?.pinnedAt ?? sessionData?.isPinned)
    // the agent works or the sandbox (Computer) is up: Stop session pauses both
    const canStop =
        ['PROVISIONING', 'RUNNING'].includes(sessionData?.vmStatus ?? '') ||
        ['STARTING', 'RUNNING'].includes(sessionData?.sandboxStatus ?? '')

    const navigate = useNavigate()
    const sessionActions = useSessionActions(() => navigate('/'))
    const linksFor = useSessionLinks()
    const onNewInRepo = sessionData ? linksFor(sessionData).onNewInRepo : undefined
    const [dialog, setDialog] = useState<'insights' | 'feedback' | 'report' | null>(null)
    const [isLinkCopied, setIsLinkCopied] = useState(false)
    const [stopError, setStopError] = useState<string | null>(null)

    // the run state changes on its own, so the menu reads the session again when it opens
    const openMoreMenu = () => {
        if (!isMoreMenuOpen && projectId) {
            void queryClient.invalidateQueries({ queryKey: ['session', projectId] })
        }
        setStopError(null)
        setIsMoreMenuOpen(!isMoreMenuOpen)
    }

    React.useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
                setIsMoreMenuOpen(false)
            }
        }
        if (isMoreMenuOpen) {
            document.addEventListener('mousedown', handleClickOutside)
        }
        return () => {
            document.removeEventListener('mousedown', handleClickOutside)
        }
    }, [isMoreMenuOpen])

    const [isPrTooltipOpen, setIsPrTooltipOpen] = useState(false)
    const [isCopiedBranch, setIsCopiedBranch] = useState(false)
    const [hoveredPrIcon, setHoveredPrIcon] = useState<'copy' | 'github' | null>(null)
    const prTimeoutRef = React.useRef<NodeJS.Timeout | null>(null)

    const handlePrMouseEnter = () => {
        if (prTimeoutRef.current) clearTimeout(prTimeoutRef.current)
        setIsPrTooltipOpen(true)
    }

    const handlePrMouseLeave = () => {
        prTimeoutRef.current = setTimeout(() => {
            setIsPrTooltipOpen(false)
            setHoveredPrIcon(null)
        }, 150)
    }

    // only a real pull request gets the badge: its number, title, branch and link
    const storedPullRequest = useAppStore((state) => state.pullRequest)
    const pullRequest = realPullRequestOf(storedPullRequest, sessionData)
    // a branch a run pushed with no pull request: "Create pull request"
    const pushedBranch = offeredPushedBranch(storedPullRequest, sessionData)
    const createPullRequest = useCreatePullRequest(projectId)
    const prUrl = pullRequest?.url ?? null
    const prBranch = pullRequest?.branch ?? null

    const handleCopyBranch = (e: React.MouseEvent) => {
        e.stopPropagation()
        e.preventDefault()
        if (!prBranch) return
        navigator.clipboard.writeText(prBranch).then(
            () => {
                setIsCopiedBranch(true)
                setTimeout(() => setIsCopiedBranch(false), 2000)
            },
            (error: unknown) => {
                console.warn('[WorkspaceHeaderActions] could not copy the branch', error)
            }
        )
    }

    const handleOpenPullRequest = (e: React.MouseEvent) => {
        e.stopPropagation()
        e.preventDefault()
        if (prUrl) window.open(prUrl, '_blank', 'noopener,noreferrer')
    }

    const handleToggleArchive = React.useCallback(async () => {
        if (!projectId) return
        setIsMoreMenuOpen(false)
        const nextArchived = !isArchived

        // Optimistically update React Query cache immediately
        queryClient.setQueryData(['session', projectId], (old: any) =>
            old ? { ...old, isArchived: nextArchived } : { id: projectId, isArchived: nextArchived }
        )
        queryClient.setQueriesData({ queryKey: ['sessions'] }, (old: any) => {
            if (!old) return old
            if (Array.isArray(old)) {
                return old.map((s) =>
                    s && s.id === projectId ? { ...s, isArchived: nextArchived } : s
                )
            }
            if (Array.isArray(old.sessions)) {
                return {
                    ...old,
                    sessions: old.sessions.map((s: any) =>
                        s && s.id === projectId ? { ...s, isArchived: nextArchived } : s
                    ),
                }
            }
            return old
        })

        try {
            if (isArchived) {
                await sessionAPI.unarchiveSession(projectId)
            } else {
                await sessionAPI.archiveSession(projectId)
            }
        } catch (err) {
            console.error('Failed to toggle archive', err)
        } finally {
            queryClient.invalidateQueries({ queryKey: ['session', projectId] })
            queryClient.invalidateQueries({ queryKey: ['sessions'] })
        }
    }, [isArchived, projectId, queryClient])

    const closeMenu = () => setIsMoreMenuOpen(false)

    const copyLink = () => {
        if (!projectId) return
        const url = `${window.location.origin}/sessions/${projectId}`
        navigator.clipboard.writeText(url).then(
            () => {
                setIsLinkCopied(true)
                setTimeout(() => {
                    setIsLinkCopied(false)
                    closeMenu()
                }, 700)
            },
            (error: unknown) => {
                console.warn('[WorkspaceHeaderActions] could not copy the session link', error)
            }
        )
    }

    // ends the agent run and pauses the sandbox; the next prompt resumes it
    const stopSession = async () => {
        if (!projectId) return
        try {
            await sandboxAPI.stop(projectId)
            closeMenu()
        } catch (error) {
            setStopError(error instanceof Error ? error.message : 'Could not stop the session.')
        } finally {
            void queryClient.invalidateQueries({ queryKey: ['session', projectId] })
            void queryClient.invalidateQueries({ queryKey: ['sessions'] })
            // the worker pauses the sandbox a moment later
            setTimeout(() => {
                void queryClient.invalidateQueries({ queryKey: ['session', projectId] })
                void queryClient.invalidateQueries({ queryKey: ['sessions'] })
            }, 2000)
        }
    }

    const openDialog = (next: 'insights' | 'feedback' | 'report') => {
        closeMenu()
        setDialog(next)
    }

    type MenuItem = {
        id: string
        label: string
        icon: React.ReactNode
        action: () => void
        tone?: 'warn' | 'danger'
    }

    const iconClass = 'w-4 h-4'
    const menuGroups: MenuItem[][] = [
        [
            ...(!isArchived && sessionData
                ? [
                      {
                          id: isPinned ? 'unpin' : 'pin',
                          label: isPinned ? 'Unpin' : 'Pin',
                          icon: isPinned ? (
                              <PinOff className={iconClass} />
                          ) : (
                              <Pin className={iconClass} />
                          ),
                          action: () => {
                              closeMenu()
                              sessionActions.togglePin({ ...sessionData, isPinned })
                          },
                      },
                  ]
                : []),
            {
                id: 'rename',
                label: 'Rename',
                icon: <Pencil className={iconClass} />,
                action: () => {
                    closeMenu()
                    onStartRename?.()
                },
            },
            {
                id: 'edit_tags',
                label: 'Edit tags',
                icon: <Tag className={iconClass} />,
                action: () => {
                    closeMenu()
                    onOpenTagsModal?.()
                },
            },
            {
                id: 'copy_link',
                label: isLinkCopied ? 'Link copied' : 'Copy link',
                icon: isLinkCopied ? (
                    <Check className={`${iconClass} text-emerald-400`} />
                ) : (
                    <Link2 className={iconClass} />
                ),
                action: copyLink,
            },
            ...(onNewInRepo
                ? [
                      {
                          id: 'new_in_repo',
                          label: 'New session in this repo',
                          icon: <GitBranchPlus className={iconClass} />,
                          action: () => {
                              closeMenu()
                              onNewInRepo()
                          },
                      },
                  ]
                : []),
        ],
        [
            {
                id: 'insights',
                label: 'Session insights',
                icon: <BarChart3 className={iconClass} />,
                action: () => openDialog('insights'),
            },
            {
                id: 'feedback',
                label: 'Give feedback',
                icon: <MessageSquare className={iconClass} />,
                action: () => openDialog('feedback'),
            },
            {
                id: 'report',
                label: 'Report session',
                icon: <Flag className={iconClass} />,
                action: () => openDialog('report'),
            },
        ],
        [
            ...(canStop
                ? [
                      {
                          id: 'stop',
                          label: 'Stop session',
                          icon: <Square className={iconClass} />,
                          action: () => void stopSession(),
                          tone: 'warn' as const,
                      },
                  ]
                : []),
            {
                id: isArchived ? 'unarchive' : 'archive',
                label: isArchived ? 'Unarchive' : 'Archive',
                icon: isArchived ? (
                    <ArchiveRestore className={iconClass} />
                ) : (
                    <Archive className={iconClass} />
                ),
                // an archive asks first, an unarchive does not
                action: () => {
                    if (isArchived) {
                        void handleToggleArchive()
                        return
                    }
                    closeMenu()
                    confirmArchive(() => void handleToggleArchive())
                },
            },
            ...(sessionData
                ? [
                      {
                          id: 'delete',
                          label: 'Delete',
                          icon: <Trash2 className={iconClass} />,
                          action: () => {
                              closeMenu()
                              sessionActions.openDelete(sessionData)
                          },
                          tone: 'danger' as const,
                      },
                  ]
                : []),
        ],
    ]

    return (
        <div className="flex items-center gap-1 shrink-0">
            {showMenu && (
                <>
                    {archiveModal}
                    {sessionActions.modals}
                    <SessionInsightsModal
                        isOpen={dialog === 'insights'}
                        onClose={() => setDialog(null)}
                        session={sessionData}
                    />
                    <ProfileFeedbackModal
                        isOpen={dialog === 'feedback' || dialog === 'report'}
                        onClose={() => setDialog(null)}
                        kind={dialog === 'report' ? 'report' : 'feedback'}
                        sessionId={projectId}
                    />
                </>
            )}
            {/* Archived indicator badge */}
            {showStatus && isArchived && (
                <Tooltip content="This session is archived" position="bottom">
                    <span className="hidden sm:inline px-1.5 text-[12px] text-[#8E8D8C] select-none">
                        Archived
                    </span>
                </Tooltip>
            )}

            {/* a pushed branch with no pull request: open one on the git host */}
            {showStatus && pushedBranch && (
                <Tooltip
                    content={createPullRequest.error ?? `Open a pull request for ${pushedBranch}`}
                    position="bottom"
                    align="end"
                >
                    <button
                        type="button"
                        onClick={() => void createPullRequest.create()}
                        disabled={createPullRequest.isPending}
                        data-error={createPullRequest.error ? 'true' : undefined}
                        className="hidden md:inline-flex items-center h-7 px-2.5 mx-0.5 rounded-lg border border-[#333333] bg-[#1E1E1E] text-[12px] font-medium text-[#EDEDEF] hover:bg-[#262626] transition-colors cursor-pointer outline-none disabled:opacity-60 disabled:cursor-default"
                    >
                        {createPullRequest.isPending
                            ? 'Creating pull request…'
                            : 'Create pull request'}
                    </button>
                </Tooltip>
            )}

            {/* PR badge with a hover card: only in the chat header while the workspace is
                hidden, since the PR tab shows the pull request otherwise (B1-B) */}
            {showStatus && part !== 'status' && pullRequest && (
                <div
                    className="hidden lg:flex items-center mx-0.5 relative"
                    onMouseEnter={handlePrMouseEnter}
                    onMouseLeave={handlePrMouseLeave}
                >
                    <div
                        onClick={handleOpenPullRequest}
                        className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#1C1A22] border border-[#2E2838] text-[11px] font-mono text-[#C084FC] hover:bg-[#252030] hover:border-[#3E344A] transition-colors select-none ${prUrl ? 'cursor-pointer' : 'cursor-default'}`}
                        title={
                            prUrl
                                ? `Open pull request #${pullRequest.number}`
                                : `Pull request #${pullRequest.number}`
                        }
                    >
                        <Icons.GitPullRequest className="w-3.5 h-3.5 text-[#C084FC]" />
                        <span className="font-medium tracking-tight text-[#C084FC]">
                            #{pullRequest.number}
                        </span>
                    </div>

                    {/* PR Info Tooltip Popup */}
                    {isPrTooltipOpen && (
                        <div
                            className="absolute right-0 top-full mt-1.5 z-50 flex w-[300px] flex-col rounded-xl border border-[#2F2F2F] bg-[#1E1E1E] px-2.5 py-1.5 shadow-2xl animate-in fade-in zoom-in-95 duration-150 select-none font-sans"
                            onMouseEnter={handlePrMouseEnter}
                            onMouseLeave={handlePrMouseLeave}
                            onClick={(e) => e.stopPropagation()}
                        >
                            {/* Top Row: PR Title + Action Icons (Copy & Open) */}
                            <div className="flex items-center justify-between gap-1.5">
                                {pullRequest.title ? (
                                    <button
                                        type="button"
                                        onClick={handleOpenPullRequest}
                                        className="truncate text-left text-[12.5px] font-medium text-[#E1E1E1] hover:text-purple-300 transition-colors max-w-[190px] leading-snug cursor-pointer"
                                        title={pullRequest.title}
                                    >
                                        {pullRequest.title}
                                    </button>
                                ) : (
                                    <span />
                                )}

                                {(prBranch || prUrl) && (
                                    <div className="flex items-center gap-0.5 shrink-0 relative bg-[#262626]/90 border border-[#333333] rounded-md p-0.5">
                                        {hoveredPrIcon && (
                                            <div className="absolute bottom-full mb-1.5 left-1/2 -translate-x-1/2 pointer-events-none z-50">
                                                <div className="rounded-md bg-[#181818] border border-[#333333] px-2 py-0.5 text-[10.5px] font-medium text-[#FFFFFF] shadow-xl whitespace-nowrap">
                                                    {hoveredPrIcon === 'copy'
                                                        ? isCopiedBranch
                                                            ? 'Copied!'
                                                            : 'Copy branch name'
                                                        : 'Open pull request'}
                                                </div>
                                            </div>
                                        )}

                                        {prBranch && (
                                            <button
                                                type="button"
                                                onClick={handleCopyBranch}
                                                onMouseEnter={() => setHoveredPrIcon('copy')}
                                                onMouseLeave={() => setHoveredPrIcon(null)}
                                                className={`flex h-5 w-5 items-center justify-center rounded text-[#999999] transition-colors hover:bg-[#333333] hover:text-[#FFFFFF] outline-none cursor-pointer ${
                                                    isCopiedBranch
                                                        ? 'bg-[#333333] text-emerald-400'
                                                        : ''
                                                }`}
                                                aria-label="Copy branch name"
                                            >
                                                {isCopiedBranch ? (
                                                    <Icons.Check className="h-3 w-3 text-emerald-400" />
                                                ) : (
                                                    <Icons.Copy className="h-3 w-3" />
                                                )}
                                            </button>
                                        )}

                                        {prUrl && (
                                            <button
                                                type="button"
                                                onClick={handleOpenPullRequest}
                                                onMouseEnter={() => setHoveredPrIcon('github')}
                                                onMouseLeave={() => setHoveredPrIcon(null)}
                                                className="flex h-5 w-5 items-center justify-center rounded text-[#999999] transition-colors hover:bg-[#333333] hover:text-[#FFFFFF] outline-none cursor-pointer"
                                                aria-label="Open pull request"
                                            >
                                                <Icons.Github className="h-3 w-3" />
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Bottom Row: number, state and branch */}
                            <div className="mt-0.5 flex items-center gap-1 text-[11px] leading-tight pt-0.5">
                                <Icons.GitPullRequest className="w-3 h-3 text-[#C084FC] shrink-0" />
                                <span className="truncate text-[#999999] font-normal">
                                    #{pullRequest.number}
                                </span>
                                {pullRequest.state && (
                                    <>
                                        <span className="text-[#555555] select-none">•</span>
                                        <span className="font-medium text-[#10B981] text-[11px] capitalize">
                                            {pullRequest.state}
                                        </span>
                                    </>
                                )}
                                {prBranch && (
                                    <>
                                        <span className="text-[#555555] select-none">•</span>
                                        <span
                                            className="truncate font-mono text-[10.5px] text-[#888888] max-w-[120px]"
                                            title={prBranch}
                                        >
                                            {prBranch}
                                        </span>
                                    </>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* 3 dots menu */}
            {showMenu && (
                <div className="relative" ref={moreMenuRef}>
                    <Tooltip
                        content="More options"
                        position="bottom"
                        align="end"
                        disabled={isMoreMenuOpen}
                    >
                        <Button
                            variant="ghost"
                            size="icon"
                            onClick={openMoreMenu}
                            className={`text-[#91908F] hover:text-white hidden md:flex h-8 w-8 transition-colors outline-none border-none ring-0 focus:outline-none cursor-pointer ${isMoreMenuOpen ? 'text-white bg-white/5' : ''}`}
                        >
                            <MoreHorizontal size={16} />
                        </Button>
                    </Tooltip>

                    {isMoreMenuOpen && (
                        <div
                            role="menu"
                            className="absolute right-0 top-full mt-2 w-[215px] bg-[#1E1E1E] border border-[#272727] rounded-xl shadow-2xl z-50 p-1 flex flex-col font-sans animate-in fade-in zoom-in-95 duration-100 select-none"
                        >
                            {menuGroups
                                .filter((group) => group.length > 0)
                                .map((group) => (
                                    <React.Fragment key={group[0].id}>
                                        <div className="flex flex-col">
                                            {group.map((item) => (
                                                <button
                                                    key={item.id}
                                                    type="button"
                                                    role="menuitem"
                                                    onClick={item.action}
                                                    className={`flex items-center gap-2.5 w-full whitespace-nowrap pl-2.5 pr-3.5 py-[5px] rounded-md text-[13px] hover:bg-white/5 transition-colors text-left outline-none cursor-pointer ${
                                                        item.tone === 'danger'
                                                            ? 'text-red-400 hover:text-red-300'
                                                            : item.tone === 'warn'
                                                              ? 'text-amber-400 hover:text-amber-300'
                                                              : 'text-[#EDEDEF] hover:text-white'
                                                    }`}
                                                >
                                                    <span
                                                        className={
                                                            item.tone
                                                                ? 'shrink-0'
                                                                : 'text-[#8E8D8C] shrink-0'
                                                        }
                                                    >
                                                        {item.icon}
                                                    </span>
                                                    <span className="truncate">{item.label}</span>
                                                </button>
                                            ))}
                                        </div>
                                    </React.Fragment>
                                ))}
                            {stopError && (
                                <p className="px-2.5 pt-1 pb-1.5 text-[12px] text-red-400">
                                    {stopError}
                                </p>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* Workspace panel toggle */}
            {showStatus && onTogglePreview && (
                <Tooltip
                    content={isPreviewCollapsed ? 'Show workspace' : 'Hide workspace'}
                    position="bottom"
                    align="end"
                >
                    <Button
                        variant="ghost"
                        size="icon"
                        aria-label={isPreviewCollapsed ? 'Show workspace' : 'Hide workspace'}
                        onClick={onTogglePreview}
                        className="text-[#91908F] hover:text-white hidden md:flex h-8 w-8 transition-colors outline-none border-none ring-0 focus:outline-none cursor-pointer group"
                    >
                        <Icons.SidebarToggle className="w-4 h-4 text-[#91908F] group-hover:text-white" />
                    </Button>
                </Tooltip>
            )}
        </div>
    )
}

export const OutputHeaderActions = WorkspaceHeaderActions
