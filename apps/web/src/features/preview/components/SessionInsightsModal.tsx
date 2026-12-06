import { useQuery } from '@tanstack/react-query'
import React from 'react'

import type { BackendSession } from '@/features/sessions/api/session'

import { FactsBox, FormError, ListSkeleton } from '@/features/connections/components/ConnectionsUi'
import { sessionAPI } from '@/features/sessions/api/session'
import { Modal } from '@/shared/components/ui/Modal'
import { formatTokenCount, formatUsd } from '@/shared/lib/format'
import { formatRelativeTime } from '@/shared/lib/relativeTime'

interface SessionInsightsModalProps {
    isOpen: boolean
    onClose: () => void
    session: BackendSession | null | undefined
}

// the words of the sandbox states, as the Sandboxes settings page says them
const SANDBOX_LABELS: Record<string, string> = {
    STARTING: 'Starting',
    RUNNING: 'Running',
    PAUSED: 'Paused',
    STOPPED: 'Stopped',
}

/** Session insights: the facts of one session from what the server keeps (usage, context) */
export const SessionInsightsModal: React.FC<SessionInsightsModalProps> = ({
    isOpen,
    onClose,
    session,
}) => {
    const sessionId = session?.id ?? null

    const usage = useQuery({
        queryKey: ['session-usage', sessionId],
        queryFn: () => sessionAPI.getSessionUsage(sessionId as string),
        enabled: isOpen && Boolean(sessionId),
        staleTime: 0,
    })
    const context = useQuery({
        queryKey: ['session-context', sessionId],
        queryFn: () => sessionAPI.getContext(sessionId as string),
        enabled: isOpen && Boolean(sessionId),
        staleTime: 0,
    })

    const rows = React.useMemo(() => {
        if (!session) return []
        const list: { label: string; value: React.ReactNode }[] = []

        const model = context.data?.model ?? session.config?.model
        if (model) list.push({ label: 'Model', value: model })

        if (session.githubRepoOwner && session.githubRepoName) {
            const repo = `${session.githubRepoOwner}/${session.githubRepoName}`
            list.push({
                label: 'Repository',
                value: session.branch ? `${repo} · ${session.branch}` : repo,
            })
        }
        if (session.prNumber) {
            list.push({
                label: 'Pull request',
                value: session.prState
                    ? `#${session.prNumber} · ${session.prState}`
                    : `#${session.prNumber}`,
            })
        }
        const sandbox = session.sandboxStatus ? SANDBOX_LABELS[session.sandboxStatus] : null
        if (sandbox) list.push({ label: 'Computer', value: sandbox })

        list.push({ label: 'Started', value: formatRelativeTime(session.createdAt) })
        list.push({ label: 'Last active', value: formatRelativeTime(session.updatedAt) })

        if (context.data) {
            list.push({ label: 'Messages', value: String(context.data.messages) })
            const { usedTokens, limitTokens, percent } = context.data
            list.push({
                label: 'Context',
                value: limitTokens
                    ? `${formatTokenCount(usedTokens)} of ${formatTokenCount(limitTokens)}${percent !== null ? ` (${Math.round(percent)}%)` : ''}`
                    : formatTokenCount(usedTokens),
            })
        }

        if (usage.data) {
            const requests = usage.data.byModel.reduce((sum, row) => sum + row.requests, 0)
            const ownKeyOnly =
                usage.data.byModel.length > 0 &&
                usage.data.byModel.every((row) => row.billingSource === 'OWN_KEY')
            list.push({ label: 'Requests', value: String(requests) })
            list.push({
                label: 'Tokens',
                value: `${formatTokenCount(usage.data.inputTokens, { precise: true })} in · ${formatTokenCount(usage.data.outputTokens, { precise: true })} out`,
            })
            list.push({
                label: 'Credits used',
                value: ownKeyOnly ? 'None (your key)' : formatUsd(usage.data.costInCents),
            })
        }
        return list
    }, [session, usage.data, context.data])

    const isLoading = usage.isLoading || context.isLoading
    const failed = usage.isError && context.isError

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title="Session insights"
            description={session?.title ?? undefined}
            variant="premium"
            showLogo={false}
            sheetOnPhone
        >
            {isLoading ? (
                <ListSkeleton />
            ) : (
                <div className="flex flex-col gap-3">
                    <FactsBox rows={rows} />
                    {failed && <FormError>Could not load the usage of this session.</FormError>}
                </div>
            )}
        </Modal>
    )
}
