import { useQuery } from '@tanstack/react-query'
import { Check, Copy } from 'lucide-react'
import React from 'react'

import type { Message } from '@/features/chat/types'
import type { BackendMessage, BackendSession } from '@/features/sessions/api/session'

import { useAppStore } from '@/app/store'
import { mapBackendMessageToUIMessage } from '@/features/chat/utils'
import { FormError, ListSkeleton } from '@/features/connections/components/ConnectionsUi'
import {
    chatChanges,
    formatWorked,
    modelCostWords,
    modelName,
    prStateWord,
    shortSessionId,
    shortTokens,
    timeWorked,
    usageByModel,
} from '@/features/preview/lib/sessionInsights'
import { sessionAPI } from '@/features/sessions/api/session'
import { sessionRunState } from '@/features/sessions/lib/runState'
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
const COPIED_MS = 1500
/** the most pages of 100 messages read for a session that is not open */
const MAX_MESSAGE_PAGES = 30

export interface Row {
    key: string
    label: string
    value: React.ReactNode
    /** the context in use, 0 to 100: a thin bar under the value */
    meter?: number
}

/** the run state in words, by the one rule every list uses (runState.ts, R1) */
const statusOf = (session: BackendSession): { word: string; dot: string | null } => {
    const state = sessionRunState(session)
    if (state === 'needs-answer') return { word: 'Needs answer', dot: 'bg-[#E5B567]' }
    if (state === 'running') return { word: 'Running', dot: 'bg-[#4ADE80]' }
    if (state === 'starting') return { word: 'Starting', dot: 'bg-[#E5B567]' }
    if (session.vmStatus === 'FAILED') return { word: 'Failed', dot: 'bg-[#F87171]' }
    return { word: 'Idle', dot: null }
}

/** the web page of the repository on its git host */
const repoUrlOf = (session: BackendSession): string | null => {
    const url = session.githubRepoUrl || session.repoUrl
    if (url && /^https?:\/\//.test(url)) return url.replace(/\.git$/, '')
    if (session.gitProvider === 'GITLAB') return null
    return session.githubRepoOwner && session.githubRepoName
        ? `https://github.com/${session.githubRepoOwner}/${session.githubRepoName}`
        : null
}

const linkClass =
    'text-[#D6D5C9] underline decoration-[#555] underline-offset-[3px] hover:text-white hover:decoration-[#8F8E8D]'

const ExternalLink: React.FC<{ href: string | null; children: React.ReactNode }> = ({
    href,
    children,
}) =>
    href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
            {children}
        </a>
    ) : (
        <>{children}</>
    )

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

export const SubHeading: React.FC<{ first?: boolean; children: React.ReactNode }> = ({
    first,
    children,
}) => (
    <div className={`text-[12.5px] font-medium text-[#CBCACA] mb-1 ${first ? '' : 'mt-4'}`}>
        {children}
    </div>
)

/** the rows of one part: label on the left, value on the right, on the dialog itself (no box) */
export const Rows: React.FC<{ label: string; rows: Row[] }> = ({ label, rows }) => (
    <div role="list" aria-label={label} className="flex flex-col">
        {rows.map((row) => (
            <div key={row.key} role="listitem" className="flex items-start gap-3 py-[7px]">
                <span className="w-[104px] shrink-0 text-[12.5px] leading-[20px] text-[#7B7A79]">
                    {row.label}
                </span>
                <div className="min-w-0 flex-1 text-[13px] leading-[20px] text-[#D6D5C9] break-words">
                    {row.value}
                    {row.meter !== undefined && (
                        <div
                            role="meter"
                            aria-label="Context in use"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={row.meter}
                            className="h-1 mt-1.5 rounded-sm bg-[#2A2A2A] overflow-hidden"
                        >
                            <div
                                className="h-full rounded-sm bg-[#87B2F4]"
                                style={{ width: `${row.meter}%` }}
                            />
                        </div>
                    )}
                </div>
            </div>
        ))}
    </div>
)

/**
 * Session insights: the facts of one session in two parts, straight on the dialog with no
 * boxes. Session (status, repository, branch, pull request, computer, times, the time worked
 * and the files changed, from the chat) and Usage (models, context, tokens, requests,
 * credits and the session id, from what the server keeps).
 */
export const SessionInsightsModal: React.FC<SessionInsightsModalProps> = ({
    isOpen,
    onClose,
    session: listSession,
}) => {
    const sessionId = listSession?.id ?? null

    // the list row has no computer state or model: read the session itself while open
    const detail = useQuery({
        queryKey: ['session', sessionId],
        queryFn: () => sessionAPI.getSession(sessionId as string),
        enabled: isOpen && Boolean(sessionId),
        staleTime: 5_000,
    })
    const session = React.useMemo(
        () => (listSession ? { ...listSession, ...(detail.data ?? {}) } : listSession),
        [listSession, detail.data]
    )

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

        const status = statusOf(session)
        list.push({
            key: 'status',
            label: 'Status',
            value: (
                <span className="inline-flex items-center gap-1.5">
                    {status.dot && <span className={`w-1.5 h-1.5 rounded-full ${status.dot}`} />}
                    {status.word}
                </span>
            ),
        })

        if (session.githubRepoOwner && session.githubRepoName) {
            list.push({
                key: 'repo',
                label: 'Repository',
                value: (
                    <ExternalLink href={repoUrlOf(session)}>
                        {session.githubRepoOwner}/{session.githubRepoName}
                    </ExternalLink>
                ),
            })
        }
        const branch = session.pushedBranch || session.prBranch || session.branch
        if (branch) {
            list.push({
                key: 'branch',
                label: 'Branch',
                value: <span className="font-mono text-[12.5px]">{branch}</span>,
            })
        }
        if (session.prNumber) {
            list.push({
                key: 'pr',
                label: 'Pull request',
                value: (
                    <>
                        <ExternalLink href={session.prUrl ?? null}>
                            #{session.prNumber}
                        </ExternalLink>
                        {session.prState ? ` · ${prStateWord(session.prState)}` : ''}
                    </>
                ),
            })
        }
        const sandbox = session.sandboxStatus ? SANDBOX_LABELS[session.sandboxStatus] : null
        if (sandbox) list.push({ key: 'computer', label: 'Computer', value: sandbox })

        list.push({
            key: 'started',
            label: 'Started',
            value: formatRelativeTime(session.createdAt),
        })
        list.push({
            key: 'active',
            label: 'Last active',
            value: formatRelativeTime(session.updatedAt),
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

    const [copied, setCopied] = React.useState(false)
    const copiedTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    React.useEffect(
        () => () => {
            if (copiedTimer.current) clearTimeout(copiedTimer.current)
        },
        []
    )
    const copyId = React.useCallback(() => {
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
    }, [sessionId])

    const usageRows = React.useMemo(() => {
        if (!session) return []
        const list: Row[] = []

        const models = usage.data ? usageByModel(usage.data) : []
        if (models.length > 1) {
            // more than one model: one row, a line per model with what it cost
            list.push({
                key: 'models',
                label: 'Models',
                value: (
                    <div className="flex flex-col">
                        {[...models]
                            .sort((x, y) => y.costInCents - x.costInCents)
                            .map((row) => (
                                <div key={row.model} className="flex justify-between gap-3">
                                    <span className="min-w-0 truncate">{row.name}</span>
                                    <span className="shrink-0 text-[#8F8E8D]">
                                        {modelCostWords(row, formatUsd)}
                                    </span>
                                </div>
                            ))}
                    </div>
                ),
            })
        } else {
            const name = context.data?.model
                ? modelName(context.data.model, context.data.modelLabel)
                : (models[0]?.name ??
                  (session.config?.model ? modelName(session.config.model) : null))
            if (name) list.push({ key: 'model', label: 'Model', value: name })
        }

        // the row shows only with the limit known: a count with no limit says little
        if (context.data?.limitTokens) {
            const { usedTokens, limitTokens, percent } = context.data
            const shown = percent !== null ? Math.min(100, Math.max(0, Math.round(percent))) : null
            list.push({
                key: 'context',
                label: 'Context',
                value: `${shortTokens(usedTokens)} of ${shortTokens(limitTokens)}${shown !== null ? ` · ${shown}%` : ''}`,
                meter: shown ?? undefined,
            })
        }

        if (usage.data) {
            const requests = usage.data.byModel.reduce((sum, row) => sum + row.requests, 0)
            const ownKeyOnly = models.length > 0 && models.every((row) => row.ownKeyOnly)
            list.push({
                key: 'tokens',
                label: 'Tokens',
                value: `${shortTokens(usage.data.inputTokens)} in · ${shortTokens(usage.data.outputTokens)} out`,
            })
            list.push({ key: 'requests', label: 'Requests', value: String(requests) })
            list.push({
                key: 'credits',
                label: 'Credits used',
                value: ownKeyOnly ? 'None (your key)' : formatUsd(usage.data.costInCents),
            })
        }

        if (sessionId) {
            list.push({
                key: 'id',
                label: 'Session ID',
                value: (
                    <span className="inline-flex items-center gap-1.5">
                        <span className="font-mono text-[12.5px]">{shortSessionId(sessionId)}</span>
                        <button
                            type="button"
                            onClick={copyId}
                            aria-label={copied ? 'Copied' : 'Copy session ID'}
                            title={copied ? 'Copied' : 'Copy session ID'}
                            // A25: 14px to look at, 40px to tap on a touch screen
                            className="relative tap-area [--tap:13px] inline-flex items-center gap-1 text-[#7B7A79] hover:text-white cursor-pointer transition-colors"
                        >
                            {copied ? (
                                <>
                                    <Check className="w-3.5 h-3.5" />
                                    <span className="text-[12px]">Copied</span>
                                </>
                            ) : (
                                <Copy className="w-3.5 h-3.5" />
                            )}
                        </button>
                    </span>
                ),
            })
        }
        return list
    }, [session, sessionId, usage.data, context.data, copied, copyId])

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
            maxWidth="max-w-[520px]"
            sheetOnPhone
        >
            {isLoading ? (
                <ListSkeleton />
            ) : (
                <div className="flex flex-col">
                    {sessionRows.length > 0 && (
                        <>
                            <SubHeading first>Session</SubHeading>
                            <Rows label="Session" rows={sessionRows} />
                        </>
                    )}
                    {usageRows.length > 0 && (
                        <>
                            <SubHeading first={sessionRows.length === 0}>Usage</SubHeading>
                            <Rows label="Usage" rows={usageRows} />
                        </>
                    )}
                    {failed && (
                        <div className="mt-3">
                            <FormError>Could not load the usage of this session.</FormError>
                        </div>
                    )}
                </div>
            )}
        </Modal>
    )
}
