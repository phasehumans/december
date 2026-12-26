import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, GitMerge } from 'lucide-react'
import React from 'react'

import {
    FailMark,
    FixButton,
    MutedMark,
    OkMark,
    RadioMark,
    RunningMark,
    WriteError,
    buttonClass,
    primaryButtonClass,
} from './PullRequestParts'

import type {
    MergeMethod,
    PrCheck,
    PullRequestDetail,
    PullRequestTimeline,
} from '@/features/pullrequests/types'

import { useAppStore } from '@/app/store'
import {
    usePullRequestTarget,
    usePullRequestWrite,
    writeErrorOf,
} from '@/features/preview/hooks/usePullRequestReview'
import { actorName, buildFixPrompt, checkOutcome } from '@/features/preview/lib/pullRequestReview'
import { pullRequestReviewAPI } from '@/features/pullrequests/api/pullRequestReview'
import { sessionAPI } from '@/features/sessions/api/session'
import { RelativeTime } from '@/features/sessions/components/ListParts'
import {
    MenuRow,
    menuIconClass,
    sessionMenuPanelClass,
    useMenuKeys,
} from '@/features/sessions/components/SessionMenu'
import { useSessionActions } from '@/features/sessions/hooks/useSessionActions'
import { SheetRow } from '@/shared/components/ui/BottomSheet'
import { NEW_SESSION_REQUEST_EVENT } from '@/shared/lib/appEvents'
import { cn } from '@/shared/lib/utils'

export const MERGE_LABELS: Record<MergeMethod, string> = {
    squash: 'Squash and merge',
    merge: 'Merge pull request',
    rebase: 'Rebase and merge',
}

/** the method names of the phone sheet's radio rows (P5) */
const METHOD_NAMES: Record<MergeMethod, string> = {
    merge: 'Merge commit',
    squash: 'Squash',
    rebase: 'Rebase',
}

const CONFIRM_LABELS: Record<MergeMethod, string> = {
    squash: 'Confirm squash and merge',
    merge: 'Confirm merge',
    rebase: 'Confirm rebase and merge',
}

/** S8: the viewer can read but not write */
export const READ_ONLY_LINE = 'You can read this pull request but not change it.'

const rowClass =
    'flex items-center gap-2.5 border-b border-[#262626] px-3 py-2.5 text-[13px] text-[#D6D5D4]'

/**
 * the merged or closed state of the store entry and the session lists follows a write. the
 * store holds the newest pull request: an older one of the session leaves it alone
 */
const useApplyStateToSession = (sessionId: string, number: number) => {
    const queryClient = useQueryClient()
    return React.useCallback(
        (state: 'open' | 'closed' | 'merged') => {
            const store = useAppStore.getState()
            if (store.pullRequest?.prNumber === number) {
                store.setPullRequest({ ...store.pullRequest, state })
            }
            void queryClient.invalidateQueries({ queryKey: ['session', sessionId] })
            void queryClient.invalidateQueries({ queryKey: ['sessions'] })
        },
        [queryClient, sessionId, number]
    )
}

/** Q2: after a merge the box offers to archive the session; it never archives by itself */
const ArchiveSessionButton: React.FC<{ sessionId: string }> = ({ sessionId }) => {
    const actions = useSessionActions(() =>
        window.dispatchEvent(new CustomEvent(NEW_SESSION_REQUEST_EVENT))
    )
    const { data: session } = useQuery({
        queryKey: ['session', sessionId],
        queryFn: () => sessionAPI.getSession(sessionId),
        staleTime: 5000,
    })
    if (!session || session.isArchived) return null
    return (
        <>
            <button
                type="button"
                onClick={() => actions.toggleArchive(session, 0)}
                className={buttonClass}
            >
                Archive session
            </button>
            {actions.modals}
        </>
    )
}

/** the reviews row: GitHub's review decision, else what the timeline holds */
const reviewsRow = (
    detail: PullRequestDetail,
    timeline: PullRequestTimeline | undefined
): { mark: React.ReactNode; text: string } => {
    if (detail.reviewDecision === 'approved') return { mark: <OkMark />, text: 'Approved' }
    if (detail.reviewDecision === 'changes_requested') {
        return { mark: <FailMark />, text: 'Changes requested' }
    }
    if (detail.reviewDecision === 'review_required') {
        return { mark: <MutedMark />, text: 'Review required' }
    }
    const reviews = (timeline?.items ?? []).filter((item) => item.kind === 'review')
    if (reviews.some((review) => review.kind === 'review' && review.state === 'approved')) {
        return { mark: <OkMark />, text: 'Approved' }
    }
    return {
        mark: <MutedMark />,
        text: reviews.length > 0 ? 'Reviewed' : 'No reviews yet',
    }
}

export interface MergeBoxProps {
    sessionId: string
    detail: PullRequestDetail
    timeline?: PullRequestTimeline
    checks?: PrCheck[]
    onSendToChat?: (text: string) => Promise<boolean>
    className?: string
    /** in the phone sheet: method rows and a full-width button (P5) */
    isPhone?: boolean
}

/**
 * The merge box (M1.2): reviews, checks and conflicts rows, then the action of the state:
 * merge (methods the repo allows, squash first, asks once more), Ready for review on a
 * draft, Reopen when closed, and Delete branch / Archive session after a merge.
 */
export const MergeBox: React.FC<MergeBoxProps> = ({
    sessionId,
    detail,
    timeline,
    checks,
    onSendToChat,
    className,
    isPhone = false,
}) => {
    const { viewer } = detail
    const [method, setMethod] = React.useState<MergeMethod | null>(null)
    const [isMenuOpen, setIsMenuOpen] = React.useState(false)
    // review R6: the method menu closes on a click outside and on Escape, and takes the
    // arrow keys, as every other menu
    const methodMenuRef = React.useRef<HTMLDivElement | null>(null)
    const methodTriggerRef = React.useRef<HTMLButtonElement | null>(null)
    const closeMethodMenu = React.useCallback(() => setIsMenuOpen(false), [])
    React.useEffect(() => {
        if (!isMenuOpen) return
        const onDown = (event: MouseEvent) => {
            const target = event.target as Node
            if (
                !methodMenuRef.current?.contains(target) &&
                !methodTriggerRef.current?.contains(target)
            ) {
                setIsMenuOpen(false)
            }
        }
        document.addEventListener('mousedown', onDown)
        return () => document.removeEventListener('mousedown', onDown)
    }, [isMenuOpen])
    useMenuKeys(isMenuOpen, methodMenuRef, methodTriggerRef, closeMethodMenu)
    // the head the user saw when they asked to merge; a new push while confirming cancels it,
    // so a head they never saw is not merged (the server checks the sha too)
    const [confirmSha, setConfirmSha] = React.useState<string | null>(null)
    const isConfirming = confirmSha !== null
    React.useEffect(() => {
        if (confirmSha && confirmSha !== detail.headSha) setConfirmSha(null)
    }, [confirmSha, detail.headSha])
    const applyState = useApplyStateToSession(sessionId, detail.number)
    // archiving after a merge is offered on the session's newest pull request only: an older
    // one that merged says nothing about the work still open
    const newestNumber = useAppStore((state) => state.pullRequest?.prNumber ?? null)
    const isNewest = newestNumber === null || newestNumber === detail.number
    const shownMethod: MergeMethod | null =
        method && detail.mergeMethods.includes(method) ? method : (detail.mergeMethods[0] ?? null)

    const target = usePullRequestTarget(sessionId)
    const mergeWrite = usePullRequestWrite(
        sessionId,
        (input: { method: MergeMethod; sha: string }) =>
            pullRequestReviewAPI.merge(target, { method: input.method, sha: input.sha })
    )
    const readyWrite = usePullRequestWrite(sessionId, () => pullRequestReviewAPI.markReady(target))
    const stateWrite = usePullRequestWrite(sessionId, (state: 'open' | 'closed') =>
        pullRequestReviewAPI.setState(target, state)
    )
    const branchWrite = usePullRequestWrite(sessionId, () =>
        pullRequestReviewAPI.deleteBranch(target)
    )
    const error =
        writeErrorOf(mergeWrite.error) ??
        writeErrorOf(readyWrite.error) ??
        writeErrorOf(stateWrite.error) ??
        writeErrorOf(branchWrite.error)

    const fixText = (request: Parameters<typeof buildFixPrompt>[0]['request']) => () =>
        buildFixPrompt({ number: detail.number, headRef: detail.headRef, request })

    const footerClass = 'flex flex-wrap items-center gap-2 bg-[#1c1c1c] px-3 py-2.5'

    if (detail.state === 'merged' || detail.state === 'closed') {
        const isMerged = detail.state === 'merged'
        const at = isMerged ? detail.mergedAt : detail.closedAt
        return (
            <div
                data-testid="merge-box"
                className={cn('overflow-hidden rounded-[10px] border border-[#333]', className)}
            >
                <div className={footerClass}>
                    <span className="text-[12.5px] text-[#D6D5D4]">
                        {isMerged ? `Merged by ${actorName(detail.mergedBy)}` : 'Closed'}
                        {at && (
                            <>
                                {' '}
                                <RelativeTime iso={at} />
                            </>
                        )}
                    </span>
                    <span className="flex-1" />
                    {viewer.canDeleteBranch && (
                        <button
                            type="button"
                            onClick={() => branchWrite.mutate(undefined)}
                            disabled={branchWrite.isPending}
                            className={buttonClass}
                        >
                            {branchWrite.isPending ? 'Deleting branch…' : 'Delete branch'}
                        </button>
                    )}
                    {isMerged && isNewest && <ArchiveSessionButton sessionId={sessionId} />}
                    {!isMerged && viewer.canWrite && (
                        <button
                            type="button"
                            onClick={() =>
                                stateWrite.mutate('open', { onSuccess: () => applyState('open') })
                            }
                            disabled={stateWrite.isPending}
                            className={buttonClass}
                        >
                            {stateWrite.isPending ? 'Reopening…' : 'Reopen'}
                        </button>
                    )}
                    <WriteError message={error} />
                </div>
                {!viewer.canWrite && (
                    <div className="border-t border-[#262626] px-3 py-2 text-[12.5px] text-[#8E8D8C]">
                        {READ_ONLY_LINE}
                    </div>
                )}
            </div>
        )
    }

    const reviews = reviewsRow(detail, timeline)
    const failedChecks = (checks ?? []).filter((check) => checkOutcome(check) === 'failed')
    const { total, failed, pending } = detail.checks
    const hasConflicts = detail.mergeable === false || detail.mergeableState === 'dirty'
    const isChecking = detail.mergeable === null || detail.mergeableState === 'unknown'
    const isBlocked = detail.mergeableState === 'blocked'
    const isDraft = detail.state === 'draft'

    // why the button is off, in the order a user can act on it
    const mergeBlockReason = !viewer.canWrite
        ? READ_ONLY_LINE
        : !viewer.canMerge
          ? 'You cannot merge this pull request.'
          : null
    const canMergeNow =
        Boolean(shownMethod) && viewer.canWrite && viewer.canMerge && !hasConflicts && !isBlocked

    const merge = () => {
        if (!shownMethod || !confirmSha) return
        mergeWrite.mutate(
            { method: shownMethod, sha: confirmSha },
            {
                onSuccess: () => applyState('merged'),
                onSettled: () => setConfirmSha(null),
            }
        )
    }

    return (
        <div
            data-testid="merge-box"
            aria-label="Merge box"
            className={cn('overflow-hidden rounded-[10px] border border-[#333]', className)}
        >
            <div className={rowClass}>
                {reviews.mark}
                <span>{reviews.text}</span>
            </div>
            {total > 0 && (
                <div className={rowClass}>
                    {failed > 0 ? <FailMark /> : pending > 0 ? <RunningMark /> : <OkMark />}
                    <span>
                        {failed > 0
                            ? `${failed} of ${total} checks failed`
                            : pending > 0
                              ? `${pending} of ${total} checks running`
                              : `All ${total} checks passed`}
                    </span>
                    {failed > 0 && failedChecks.length > 0 && (
                        <FixButton
                            className="ml-auto"
                            onSendToChat={onSendToChat}
                            buildText={fixText({ kind: 'checks', checks: failedChecks })}
                        />
                    )}
                </div>
            )}
            <div className={rowClass}>
                {hasConflicts ? <FailMark /> : isChecking ? <MutedMark /> : <OkMark />}
                <span>
                    {hasConflicts
                        ? `Conflicts with ${detail.baseRef}`
                        : isChecking
                          ? 'Checking for conflicts…'
                          : `No conflicts with ${detail.baseRef}`}
                </span>
                {hasConflicts && (
                    <FixButton
                        className="ml-auto"
                        onSendToChat={onSendToChat}
                        buildText={fixText({ kind: 'conflicts', baseRef: detail.baseRef })}
                    />
                )}
            </div>
            {isBlocked && !hasConflicts && (
                <div className={rowClass}>
                    <FailMark />
                    <span>Blocked by the branch rules of {detail.baseRef}</span>
                </div>
            )}

            <div className={footerClass}>
                {isDraft ? (
                    <>
                        <span className="text-[12.5px] text-[#8E8D8C]">This is a draft.</span>
                        <span className="flex-1" />
                        <button
                            type="button"
                            onClick={() => readyWrite.mutate(undefined)}
                            disabled={!viewer.canWrite || readyWrite.isPending}
                            className={primaryButtonClass}
                        >
                            {readyWrite.isPending ? 'Marking ready…' : 'Ready for review'}
                        </button>
                    </>
                ) : isConfirming && shownMethod ? (
                    <>
                        <button
                            type="button"
                            onClick={merge}
                            disabled={mergeWrite.isPending}
                            className={primaryButtonClass}
                        >
                            {mergeWrite.isPending ? 'Merging…' : CONFIRM_LABELS[shownMethod]}
                        </button>
                        <button
                            type="button"
                            onClick={() => setConfirmSha(null)}
                            disabled={mergeWrite.isPending}
                            className={buttonClass}
                        >
                            Cancel
                        </button>
                    </>
                ) : shownMethod && isPhone ? (
                    // P5: on a phone the methods are sheet rows and the button is full width
                    <div className="flex w-full flex-col gap-2">
                        {detail.mergeMethods.length > 1 && (
                            <div
                                role="radiogroup"
                                aria-label="Merge method"
                                className="flex flex-col gap-0.5"
                            >
                                {detail.mergeMethods.map((option) => (
                                    <SheetRow
                                        key={option}
                                        icon={<RadioMark checked={option === shownMethod} />}
                                        label={METHOD_NAMES[option]}
                                        active={option === shownMethod}
                                        onClick={() => setMethod(option)}
                                    />
                                ))}
                            </div>
                        )}
                        <button
                            type="button"
                            onClick={() => setConfirmSha(detail.headSha)}
                            disabled={!canMergeNow}
                            className={cn(primaryButtonClass, 'w-full py-2 text-[13px]')}
                        >
                            {MERGE_LABELS[shownMethod]}
                        </button>
                    </div>
                ) : shownMethod ? (
                    <span className="relative inline-flex">
                        <button
                            type="button"
                            onClick={() => setConfirmSha(detail.headSha)}
                            disabled={!canMergeNow}
                            className={cn(
                                primaryButtonClass,
                                detail.mergeMethods.length > 1 && 'rounded-r-none'
                            )}
                        >
                            {MERGE_LABELS[shownMethod]}
                        </button>
                        {detail.mergeMethods.length > 1 && (
                            <button
                                ref={methodTriggerRef}
                                type="button"
                                aria-label="Merge method"
                                aria-haspopup="menu"
                                aria-expanded={isMenuOpen}
                                onClick={() => setIsMenuOpen((open) => !open)}
                                disabled={!canMergeNow}
                                className={cn(
                                    primaryButtonClass,
                                    'rounded-l-none border-l border-l-[#bbb] px-1.5'
                                )}
                            >
                                <ChevronDown className="h-3.5 w-3.5" />
                            </button>
                        )}
                        {isMenuOpen && (
                            <div
                                ref={methodMenuRef}
                                role="menu"
                                className={cn(
                                    sessionMenuPanelClass,
                                    'absolute bottom-full left-0 z-20 mb-1'
                                )}
                            >
                                {detail.mergeMethods.map((option) => (
                                    <MenuRow
                                        key={option}
                                        row={{
                                            id: option,
                                            label: MERGE_LABELS[option],
                                            icon: <GitMerge className={menuIconClass} />,
                                            checked: option === shownMethod,
                                            onClick: () => {
                                                setMethod(option)
                                                setIsMenuOpen(false)
                                            },
                                        }}
                                    />
                                ))}
                            </div>
                        )}
                    </span>
                ) : (
                    <span className="text-[12.5px] text-[#8E8D8C]">
                        This repository allows no merge method.
                    </span>
                )}
                {!isDraft && mergeBlockReason && (
                    <span className="text-[12.5px] text-[#8E8D8C]">{mergeBlockReason}</span>
                )}
                {isDraft && !viewer.canWrite && (
                    <span className="text-[12.5px] text-[#8E8D8C]">{READ_ONLY_LINE}</span>
                )}
                <WriteError message={error} />
            </div>
        </div>
    )
}
