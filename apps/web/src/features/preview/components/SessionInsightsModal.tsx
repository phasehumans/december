import { useQuery } from '@tanstack/react-query'
import React from 'react'

import type { Message } from '@/features/chat/types'
import type { BackendMessage, BackendSession } from '@/features/sessions/api/session'

import { useAppStore } from '@/app/store'
import { mapBackendMessageToUIMessage } from '@/features/chat/utils'
import { FormError, ListBox, ListSkeleton } from '@/features/connections/components/ConnectionsUi'
import {
    chatChanges,
    formatWorked,
    prStateWord,
    shortTokens,
    timeWorked,
    usageByModel,
} from '@/features/preview/lib/sessionInsights'
import { listRowsClass } from '@/features/profile/components/settingsStyles'
import { sessionAPI } from '@/features/sessions/api/session'
import { Modal } from '@/shared/components/ui/Modal'
import { formatUsd } from '@/shared/lib/format'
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

/** how long "Copied" shows */
const COPIED_MS = 2000
/** the most pages of 100 messages read for a session that is not open */
const MAX_MESSAGE_PAGES = 30

interface Row {
    key: string
    label: string
    value: React.ReactNode
    /** the context in use, 0 to 100: a thin bar under the row */
    meter?: number
}

/** every message of a session, read 100 at a time from the newest back */
const loadAllMessages = async (sessionId: string): Promise<Message[]> => {
    const pages: BackendMessage[][] = []
    let before: number | undefined
    for (let i = 0; i < MAX_MESSAGE_PAGES; i++) {
        const page = await sessionAPI.getSessionMessages(sessionId, {
            beforeSequence: before,
            limit: 100,
        })
        pages.unshift(page)
        if (page.length < 100) break
        before = page[0]!.sequence
    }
    return pages.flat().map(mapBackendMessageToUIMessage)
}

const SubHeading: React.FC<{ first?: boolean; children: React.ReactNode }> = ({
    first,
    children,
}) => (
    <div className={`text-[12.5px] font-medium text-[#CBCACA] mb-1.5 ${first ? '' : 'mt-3.5'}`}>
        {children}
    </div>
)

/** the rows of one box: label on the left, value on the right, split by thin lines */
const RowsBox: React.FC<{ label: string; rows: Row[] }> = ({ label, rows }) => (
    <ListBox>
        <div role="list" aria-label={label} className={listRowsClass}>
            {rows.map((row) => (
                <div key={row.key} role="listitem" className="px-3.5 md:px-4 py-3">
                    <div className="flex items-center gap-3">
                        <span className="w-[100px] shrink-0 text-[12.5px] text-[#7B7A79]">
                            {row.label}
                        </span>
                        <span className="min-w-0 truncate text-[13px] text-[#D6D5C9]">
                            {row.value}
                        </span>
                    </div>
                    {row.meter !== undefined && (
                        <div
                            role="meter"
                            aria-label="Context in use"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={row.meter}
                            className="h-1 mt-2 ml-[112px] rounded-sm bg-[#2A2A2A] overflow-hidden"
                        >
                            <div
                                className="h-full rounded-sm bg-[#87B2F4]"
                                style={{ width: `${row.meter}%` }}
                            />
                        </div>
                    )}
                </div>
            ))}
        </div>
    </ListBox>
)

/**
 * Session insights: the facts of one session in two boxes. Session (repository, pull
 * request, computer, times, the time worked and the files changed, from the chat) and
 * Usage (models, context, tokens, credits, from what the server keeps).
 */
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

    // the chat of the open session is in the store; another session's is read for the dialog
    const isActive = useAppStore((s) => Boolean(sessionId) && s.activeProjectId === sessionId)
    // read only while the dialog is open: a closed dialog must not render on every streamed word
    const storeMessages = useAppStore((s) => (isOpen && isActive ? s.messages : null))
    const loaded = useQuery({
        queryKey: ['session-insights-messages', sessionId],
        queryFn: () => loadAllMessages(sessionId as string),
        enabled: isOpen && Boolean(sessionId) && !isActive,
        staleTime: 0,
    })
    const messages = isActive ? storeMessages : loaded.data

    const sessionRows = React.useMemo(() => {
        if (!session) return []
        const list: Row[] = []

        if (session.githubRepoOwner && session.githubRepoName) {
            const repo = `${session.githubRepoOwner}/${session.githubRepoName}`
            list.push({
                key: 'repo',
                label: 'Repository',
                value: session.branch ? `${repo} · ${session.branch}` : repo,
            })
        }
        if (session.prNumber) {
            list.push({
                key: 'pr',
                label: 'Pull request',
                value: session.prState
                    ? `#${session.prNumber} · ${prStateWord(session.prState)}`
                    : `#${session.prNumber}`,
            })
        }
        const sandbox = session.sandboxStatus ? SANDBOX_LABELS[session.sandboxStatus] : null
        if (sandbox) list.push({ key: 'computer', label: 'Computer', value: sandbox })

        list.push({
            key: 'started',
            label: 'Started',
            value: `${formatRelativeTime(session.createdAt)} · active ${formatRelativeTime(session.updatedAt)}`,
        })

        if (messages) {
            const worked = timeWorked(messages)
            if (worked) {
                list.push({
                    key: 'worked',
                    label: 'Time worked',
                    value: `${formatWorked(worked.ms)} · ${worked.turns} ${worked.turns === 1 ? 'turn' : 'turns'}`,
                })
            }
            const changes = chatChanges(messages)
            if (changes.files > 0) {
                list.push({
                    key: 'changes',
                    label: 'Changes',
                    value: (
                        <>
                            {changes.files} {changes.files === 1 ? 'file' : 'files'}{' '}
                            <span className="font-mono text-[#4ADE80]">+{changes.added}</span>{' '}
                            <span className="font-mono text-[#F87171]">-{changes.removed}</span>
                        </>
                    ),
                })
            }
        }
        return list
    }, [session, messages])

    const usageRows = React.useMemo(() => {
        if (!session) return []
        const list: Row[] = []

        const models = usage.data ? usageByModel(usage.data) : []
        if (models.length > 1) {
            // more than one model: one row each, with what it cost
            for (const row of models) {
                list.push({
                    key: `model-${row.model}`,
                    label: 'Model',
                    value: `${row.model} · ${row.ownKeyOnly ? 'your key' : formatUsd(row.costInCents)}`,
                })
            }
        } else {
            const model = context.data?.model ?? session.config?.model ?? models[0]?.model
            if (model) list.push({ key: 'model', label: 'Model', value: model })
        }

        if (context.data) {
            const { usedTokens, limitTokens, percent } = context.data
            const percentText = percent !== null ? ` · ${Math.round(percent)}%` : ''
            list.push({
                key: 'context',
                label: 'Context',
                value: limitTokens
                    ? `${shortTokens(usedTokens)} of ${shortTokens(limitTokens)}${percentText}`
                    : shortTokens(usedTokens),
                meter:
                    limitTokens && percent !== null
                        ? Math.min(100, Math.max(0, Math.round(percent)))
                        : undefined,
            })
        }

        if (usage.data) {
            const requests = usage.data.byModel.reduce((sum, row) => sum + row.requests, 0)
            const ownKeyOnly = models.length > 0 && models.every((row) => row.ownKeyOnly)
            list.push({
                key: 'tokens',
                label: 'Tokens',
                value: `${shortTokens(usage.data.inputTokens)} in · ${shortTokens(usage.data.outputTokens)} out · ${requests} ${requests === 1 ? 'request' : 'requests'}`,
            })
            list.push({
                key: 'credits',
                label: 'Credits used',
                value: ownKeyOnly ? 'None (your key)' : formatUsd(usage.data.costInCents),
            })
        }
        return list
    }, [session, usage.data, context.data])

    const [copied, setCopied] = React.useState(false)
    const copiedTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    React.useEffect(
        () => () => {
            if (copiedTimer.current) clearTimeout(copiedTimer.current)
        },
        []
    )
    const copyId = () => {
        if (!sessionId) return
        // in the click handler, so the browser allows the clipboard
        navigator.clipboard
            .writeText(sessionId)
            .then(() => {
                setCopied(true)
                if (copiedTimer.current) clearTimeout(copiedTimer.current)
                copiedTimer.current = setTimeout(() => setCopied(false), COPIED_MS)
            })
            .catch((error) => {
                console.warn('[SessionInsights] could not copy the session id', error)
            })
    }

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
                <div className="flex flex-col">
                    {sessionRows.length > 0 && (
                        <>
                            <SubHeading first>Session</SubHeading>
                            <RowsBox label="Session" rows={sessionRows} />
                        </>
                    )}
                    {usageRows.length > 0 && (
                        <>
                            <SubHeading first={sessionRows.length === 0}>Usage</SubHeading>
                            <RowsBox label="Usage" rows={usageRows} />
                        </>
                    )}
                    {failed && (
                        <div className="mt-3">
                            <FormError>Could not load the usage of this session.</FormError>
                        </div>
                    )}
                    {sessionId && (
                        <button
                            type="button"
                            onClick={copyId}
                            className="mt-3 w-fit text-[13px] text-[#7B7A79] hover:text-white cursor-pointer transition-colors"
                        >
                            {copied ? 'Copied' : 'Copy session ID'}
                        </button>
                    )}
                </div>
            )}
        </Modal>
    )
}
