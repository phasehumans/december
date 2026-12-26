import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft } from 'lucide-react'
import React from 'react'

import { ArtifactMenu } from './artifacts/ArtifactMenu'
import {
    ArtifactViewer,
    useArtifactContent,
    useArtifactPictureUrl,
} from './artifacts/ArtifactViewer'
import { WorkspaceEmptyState, WorkspaceLoadingLines } from './WorkspaceEmptyState'
import { WorkspaceSubBar } from './WorkspaceSubBar'

import type { PlanProgress } from '@/features/chat/lib/agentPlan'
import type { ArtifactTarget } from '@/features/preview/lib/workspaceTabRequest'

import { PlanChecklist } from '@/features/chat/components/PlanChecklist'
import { Collapse } from '@/features/chat/components/StepRows'
import { ModalActions } from '@/features/connections/components/ConnectionsUi'
import {
    artifactContentKey,
    artifactsAPI,
    sessionArtifactsKey,
    type SessionArtifactView,
} from '@/features/preview/api/artifacts'
import { useSessionArtifacts, useSessionPlan } from '@/features/preview/hooks/useSessionArtifacts'
import { useSessionMachine } from '@/features/preview/hooks/useSessionMachine'
import {
    artifactExtensionLabel,
    artifactKindText,
    artifactLink,
    artifactViewer,
    findRequestedArtifact,
} from '@/features/preview/lib/artifacts'
import { openOnComputer } from '@/features/preview/lib/computerOpen'
import { RelativeTime, listActionButtonClass } from '@/features/sessions/components/ListParts'
import { Modal } from '@/shared/components/ui/Modal'
import { downloadBlob } from '@/shared/lib/downloadBlob'
import { useBackToClose } from '@/shared/lib/useBackToClose'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

/** an artifact a chat row asked to open; a new id on each ask */
export interface ArtifactRequest extends ArtifactTarget {
    id: number
}

interface ArtifactsWorkspaceProps {
    sessionId?: string
    request?: ArtifactRequest | null
    /** the request was shown (or can never be): drop it */
    onRequestApplied?: (id: number) => void
    /** puts text in the session's prompt box ("Add to chat") */
    onAskAgent?: (text: string) => void
    /** December is working now: the plan's current step turns */
    isWorking?: boolean
}

// the row look of the Sessions page, on the workspace tone
const rowClass =
    'group flex w-full min-w-0 items-center gap-3 rounded-lg px-2.5 py-2 text-left font-sans transition-colors hover:bg-white/[0.04] active:bg-white/[0.04] focus-visible:bg-white/[0.04] cursor-pointer outline-none'

const thumbClass =
    'flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[#2A2928] bg-[#202020] font-mono text-[10px] text-[#8E8D8C]'

const ArtifactThumb: React.FC<{ sessionId?: string; artifact: SessionArtifactView }> = ({
    sessionId,
    artifact,
}) => {
    const viewer = artifactViewer(artifact)
    const isPicture = viewer === 'image' || viewer === 'svg'
    const content = useArtifactContent(isPicture ? sessionId : undefined, artifact.id)
    const url = useArtifactPictureUrl(artifact, isPicture ? content.data : undefined)
    return (
        <span className={thumbClass} aria-hidden="true">
            {isPicture ? (
                url ? (
                    <img
                        data-testid="artifact-thumb-image"
                        src={url}
                        alt=""
                        className="h-full w-full object-cover"
                    />
                ) : content.isError ? null : (
                    // S3-A: a soft pulse while the picture loads
                    <span
                        data-testid="artifact-thumb-loading"
                        className="h-full w-full bg-[#2A2928] motion-safe:animate-pulse"
                    />
                )
            ) : (
                artifactExtensionLabel(artifact.name)
            )}
        </span>
    )
}

/** a list row: a click opens the item; the ⋯ menu shows on hover, like the Sessions rows */
const ArtifactRow: React.FC<{
    sessionId?: string
    artifact: SessionArtifactView
    isComputerReady: boolean
    onOpen: () => void
    onAskAgent?: (text: string) => void
}> = ({ sessionId, artifact, isComputerReady, onOpen, onAskAgent }) => {
    const isPhone = useIsPhone()
    const [isMenuOpen, setIsMenuOpen] = React.useState(false)
    const { menuProps, deleteModal, actionError } = useArtifactActions({
        sessionId,
        artifact,
        isComputerReady,
        onAskAgent,
    })
    return (
        <div className="group relative flex min-w-0 items-center">
            <button
                type="button"
                data-testid="artifact-row"
                onClick={onOpen}
                className={cn(rowClass, 'pr-10')}
            >
                <ArtifactThumb sessionId={sessionId} artifact={artifact} />
                <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[13.5px] text-[#E6E4E3]">{artifact.name}</span>
                    <span className="truncate text-[12px] text-[#8E8D8C]">
                        {artifactKindText(artifact)}
                    </span>
                </span>
                {actionError ? (
                    <span role="alert" className="shrink-0 text-[12px] text-[#F87171]">
                        {actionError}
                    </span>
                ) : (
                    <span className="shrink-0 text-[12px] text-[#8E8D8C]">
                        <RelativeTime iso={artifact.createdAt} tooltipPortal />
                    </span>
                )}
            </button>
            <div
                className={cn(
                    'absolute right-2',
                    isPhone || isMenuOpen
                        ? 'opacity-100'
                        : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity'
                )}
            >
                <ArtifactMenu isPhone={isPhone} onOpenChange={setIsMenuOpen} {...menuProps} />
            </div>
            {deleteModal}
        </div>
    )
}

/** one segment per step: grey done, white current, dark to do (the plan strip's line) */
const PlanLine: React.FC<{ plan: PlanProgress }> = ({ plan }) => (
    <span aria-hidden="true" className="flex gap-[3px]">
        {plan.items.map((item, index) => (
            <i
                key={index}
                className={cn(
                    'h-[3px] min-w-[4px] flex-1 rounded-[2px]',
                    item.status === 'done'
                        ? 'bg-[#8E8D8C]'
                        : item === plan.current
                          ? 'bg-[#EDEDEF]'
                          : 'bg-[#333333]'
                )}
            />
        ))}
    </span>
)

/**
 * The plan as its own block on top of the tab (PU1-B, review CaB4w3o48ULcjs1vjC6vMb): "Plan"
 * and "2 of 4", a line of one segment per step, then the steps. A finished plan says
 * "Done · 4 steps" and its steps stay open; a click on the title folds or opens it
 */
const PlanBlock: React.FC<{ plan: PlanProgress; isWorking: boolean }> = ({ plan, isWorking }) => {
    const [open, setOpen] = React.useState(true)
    return (
        <div data-testid="artifacts-plan" className="min-w-0 px-2.5 pb-3 pt-1.5 font-sans">
            <button
                type="button"
                data-testid="artifacts-plan-row"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                className="flex w-full min-w-0 items-baseline gap-2 rounded-md text-left outline-none cursor-pointer focus-visible:bg-white/[0.04]"
            >
                <span className="text-[13.5px] font-medium text-[#EDEDEF]">Plan</span>
                <span className="ml-auto shrink-0 text-[12px] text-[#8E8D8C] transition-colors hover:text-[#D6D5D4]">
                    {plan.allDone
                        ? `Done · ${plan.total} ${plan.total === 1 ? 'step' : 'steps'}`
                        : isWorking
                          ? `${plan.done} of ${plan.total}`
                          : `${plan.done} of ${plan.total} · ${plan.total - plan.done} not done`}
                </span>
            </button>
            <div className="mt-2">
                <PlanLine plan={plan} />
            </div>
            <Collapse open={open}>
                <PlanChecklist
                    progress={plan}
                    live={isWorking && !plan.allDone}
                    ended={!isWorking}
                    className="pt-2.5"
                />
            </Collapse>
        </div>
    )
}

const DeleteArtifactModal: React.FC<{
    isOpen: boolean
    isPending: boolean
    onClose: () => void
    onConfirm: () => void
}> = ({ isOpen, isPending, onClose, onConfirm }) => (
    <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="Delete this artifact"
        description="It leaves the Artifacts tab. You cannot undo this."
        variant="premium"
        showLogo={false}
        sheetOnPhone
    >
        <form
            onSubmit={(event) => {
                event.preventDefault()
                if (!isPending) onConfirm()
            }}
            className="flex flex-col gap-4"
        >
            <ModalActions onCancel={onClose} submitLabel="Delete" danger isPending={isPending} />
        </form>
    </Modal>
)

/**
 * What the ⋯ menu of one artifact does (Download, Copy link, Add to chat, Open on the
 * computer, Delete), with its delete modal and the last error. The open item and each
 * list row use it.
 */
const useArtifactActions = (data: {
    sessionId?: string
    artifact: SessionArtifactView
    isComputerReady: boolean
    onAskAgent?: (text: string) => void
    /** the delete went through: the open item goes back to the list */
    onDeleted?: () => void
}) => {
    const { sessionId, artifact, isComputerReady, onAskAgent, onDeleted } = data
    const queryClient = useQueryClient()
    const [isDeleteOpen, setIsDeleteOpen] = React.useState(false)
    const [actionError, setActionError] = React.useState<string | null>(null)

    const remove = useMutation({
        mutationFn: () => artifactsAPI.remove(sessionId!, artifact.id),
        onSuccess: () => {
            setIsDeleteOpen(false)
            onDeleted?.()
            queryClient.setQueryData<SessionArtifactView[]>(sessionArtifactsKey(sessionId), (old) =>
                old?.filter((item) => item.id !== artifact.id)
            )
            queryClient.removeQueries({
                queryKey: artifactContentKey(sessionId ?? '', artifact.id),
            })
        },
        onError: (error: unknown) => {
            setIsDeleteOpen(false)
            setActionError(
                error instanceof Error && error.message ? error.message : 'Could not delete'
            )
        },
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: sessionArtifactsKey(sessionId) })
        },
    })

    // review R5: the file is on its way ("Downloading…"); a second click waits for it
    const [isDownloading, setIsDownloading] = React.useState(false)
    const downloadingRef = React.useRef(false)
    const handleDownload = React.useCallback(() => {
        if (!sessionId || downloadingRef.current) return
        downloadingRef.current = true
        setIsDownloading(true)
        setActionError(null)
        queryClient
            .fetchQuery({
                queryKey: artifactContentKey(sessionId, artifact.id),
                queryFn: () => artifactsAPI.contentBlob(sessionId, artifact.id),
                staleTime: Infinity,
            })
            .then(
                (blob) => downloadBlob(blob, artifact.name),
                (error: unknown) => {
                    console.warn('[Artifacts] could not download', error)
                    setActionError('Could not download')
                }
            )
            .finally(() => {
                downloadingRef.current = false
                setIsDownloading(false)
            })
    }, [queryClient, sessionId, artifact.id, artifact.name])

    // the session link with the Artifacts tab open on this item
    const handleCopyLink = React.useCallback(async (): Promise<boolean> => {
        if (!sessionId) return false
        try {
            await navigator.clipboard.writeText(artifactLink(sessionId, artifact.id))
            return true
        } catch (error) {
            console.warn('[Artifacts] could not copy the link', error)
            setActionError('Could not copy the link')
            return false
        }
    }, [sessionId, artifact.id])

    const handleAddToChat = React.useMemo(
        () =>
            onAskAgent ? () => onAskAgent(`Look at ${artifact.name} in Artifacts: `) : undefined,
        [onAskAgent, artifact.name]
    )

    // ONE1-B: an HTML artifact opens in the computer's Chromium while the computer runs
    const canOpenOnComputer =
        Boolean(sessionId) && isComputerReady && artifactViewer(artifact) === 'html'
    const handleOpenOnComputer = React.useMemo(() => {
        if (!canOpenOnComputer || !sessionId) return undefined
        return () => {
            setActionError(null)
            openOnComputer({
                sessionId,
                open: () => artifactsAPI.openOnComputer(sessionId, artifact.id),
            }).catch((error: unknown) => {
                console.warn('[Artifacts] could not open on the computer', error)
                setActionError(
                    error instanceof Error && error.message
                        ? error.message
                        : 'Could not open on the computer'
                )
            })
        }
    }, [canOpenOnComputer, sessionId, artifact.id])

    const menuProps = {
        name: artifact.name,
        onDownload: handleDownload,
        onCopyLink: handleCopyLink,
        onAddToChat: handleAddToChat,
        onOpenOnComputer: handleOpenOnComputer,
        onDelete: () => setIsDeleteOpen(true),
    }

    const deleteModal = (
        <DeleteArtifactModal
            isOpen={isDeleteOpen}
            isPending={remove.isPending}
            onClose={() => setIsDeleteOpen(false)}
            onConfirm={() => remove.mutate()}
        />
    )

    return { menuProps, deleteModal, actionError, handleDownload, isDownloading }
}

/** one artifact open in the tab: "← Artifacts", its name and the ⋯ menu over the viewer */
const OpenArtifact: React.FC<{
    sessionId?: string
    artifact: SessionArtifactView
    onBack: () => void
    onAskAgent?: (text: string) => void
}> = ({ sessionId, artifact, onBack, onAskAgent }) => {
    const isPhone = useIsPhone()
    // phones: the back gesture (or browser back) closes the item back to the list
    useBackToClose({ isOpen: isPhone, onClose: onBack })
    const machine = useSessionMachine(sessionId)
    const { menuProps, deleteModal, actionError, handleDownload, isDownloading } =
        useArtifactActions({
            sessionId,
            artifact,
            isComputerReady: machine.status === 'ready',
            onAskAgent,
            onDeleted: onBack,
        })

    return (
        <div data-testid="artifact-open" className="flex flex-1 min-h-0 flex-col">
            <WorkspaceSubBar
                status={null}
                label=""
                leading={
                    <button
                        type="button"
                        onClick={onBack}
                        className="-ml-1.5 flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-[#D6D5D4] hover:bg-white/[0.06] active:bg-white/[0.06] hover:text-white outline-none cursor-pointer"
                    >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        Artifacts
                    </button>
                }
            >
                <span className="min-w-0 flex-1 truncate text-[12px] text-[#8E8D8C]">
                    {artifact.name}
                </span>
                {actionError && (
                    <span role="alert" className="shrink-0 text-[12px] text-[#F87171]">
                        {actionError}
                    </span>
                )}
                <ArtifactMenu isPhone={isPhone} {...menuProps} />
            </WorkspaceSubBar>
            <ArtifactViewer
                sessionId={sessionId}
                artifact={artifact}
                onDownload={handleDownload}
                isDownloading={isDownloading}
            />
            {deleteModal}
        </div>
    )
}

/**
 * The Artifacts tab (AR1-C): the plan as a block on top, then what the agent shared and the
 * screenshots it took, newest first. A row opens the item in place.
 */
export const ArtifactsWorkspace: React.FC<ArtifactsWorkspaceProps> = ({
    sessionId,
    request,
    onRequestApplied,
    onAskAgent,
    isWorking = false,
}) => {
    const plan = useSessionPlan()
    const artifactsQuery = useSessionArtifacts(sessionId)
    const artifacts = React.useMemo(() => artifactsQuery.data ?? [], [artifactsQuery.data])
    const [openId, setOpenId] = React.useState<string | null>(null)
    const refetchArtifacts = artifactsQuery.refetch
    const isFetching = artifactsQuery.isFetching
    const refetchedForRef = React.useRef<number | null>(null)

    // a chat row asked for one artifact: open it once the list has it. a name the list
    // does not know yet reads the list again once
    React.useEffect(() => {
        if (!request) return
        const found = findRequestedArtifact(artifacts, request)
        if (found) {
            setOpenId(found.id)
            onRequestApplied?.(request.id)
            return
        }
        if (!request.artifactId && !request.name) {
            setOpenId(null)
            onRequestApplied?.(request.id)
            return
        }
        if (isFetching) return
        if (refetchedForRef.current !== request.id) {
            refetchedForRef.current = request.id
            void refetchArtifacts()
            return
        }
        // read again and still not there (deleted): the list shows
        setOpenId(null)
        onRequestApplied?.(request.id)
    }, [request, artifacts, isFetching, refetchArtifacts, onRequestApplied])

    // read once for every row's "Open on the computer"
    const machine = useSessionMachine(sessionId)

    const openArtifact = openId ? artifacts.find((artifact) => artifact.id === openId) : null

    if (openArtifact) {
        return (
            <div className="flex flex-1 min-h-0 flex-col bg-[var(--ws-bg,#191919)]">
                <OpenArtifact
                    key={openArtifact.id}
                    sessionId={sessionId}
                    artifact={openArtifact}
                    onBack={() => setOpenId(null)}
                    onAskAgent={onAskAgent}
                />
            </div>
        )
    }

    if (artifactsQuery.isError && !plan && artifacts.length === 0) {
        return (
            <WorkspaceEmptyState art="loadError" title="Could not load artifacts">
                <button
                    type="button"
                    onClick={() => void refetchArtifacts()}
                    className={listActionButtonClass}
                >
                    Try again
                </button>
            </WorkspaceEmptyState>
        )
    }

    // the tab always shows: with no plan and nothing shared yet, the drawing and one title
    if (!plan && artifacts.length === 0) {
        if (artifactsQuery.isLoading) {
            // review R7: grey lines while the list loads
            return <WorkspaceLoadingLines label="Loading the artifacts" />
        }
        return <WorkspaceEmptyState art="artifacts" title="No artifacts yet" />
    }

    return (
        <div
            data-testid="artifacts-list"
            data-soft-edge
            className="flex flex-1 min-h-0 flex-col overflow-y-auto chat-scrollbar bg-[var(--ws-bg,#191919)] px-2 py-2"
        >
            {plan && <PlanBlock plan={plan} isWorking={isWorking} />}
            {/* NS1-A: the same text as the Plan heading; NS3-B: shown with no plan too */}
            {artifacts.length > 0 && (
                <div className="px-2.5 pb-1 pt-1.5 font-sans text-[13.5px] font-medium text-[#EDEDEF]">
                    Shared
                </div>
            )}
            {artifacts.map((artifact) => (
                <ArtifactRow
                    key={artifact.id}
                    sessionId={sessionId}
                    artifact={artifact}
                    isComputerReady={machine.status === 'ready'}
                    onOpen={() => setOpenId(artifact.id)}
                    onAskAgent={onAskAgent}
                />
            ))}
            {artifactsQuery.isError && artifacts.length === 0 && (
                <div className="flex items-center gap-3 px-2.5 py-3 font-sans text-[13px] text-[#8E8D8C]">
                    <span>Could not load artifacts</span>
                    <button
                        type="button"
                        onClick={() => void refetchArtifacts()}
                        className={listActionButtonClass}
                    >
                        Try again
                    </button>
                </div>
            )}
        </div>
    )
}
