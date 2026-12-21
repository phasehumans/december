import React, { useState } from 'react'
import { Link } from 'react-router-dom'

import type { UsageGroup, UsageGroupPart } from '@/features/billing/api/billing'

/** the names of daily rows with no session, by their type */
const DAILY_LABELS: Record<string, string> = {
    'search-filters': 'AI search',
    'session-compact': '/compact',
    'session-btw': '/btw',
    'session-title': '/title',
}

/** the name of a usage row: its session, or what its calls were when it has none */
export const usageGroupTitle = (
    group: Pick<UsageGroup, 'title' | 'source' | 'type' | 'dailyCalls'>
): string => {
    if (group.title) return group.title
    if (group.source === 'session') return 'Untitled session'
    if (group.source === 'deleted') return 'Deleted session'
    if (group.source === 'cli') return 'Terminal session'
    if (group.source === 'daily' && group.type === 'search-filters') {
        const searches = group.dailyCalls ?? 0
        return searches > 1 ? `AI search (${searches} searches)` : 'AI search'
    }
    if (group.source === 'daily') return DAILY_LABELS[group.type ?? ''] ?? group.type ?? 'Usage'
    if (group.source === 'terminal') return 'Terminal'
    return 'Deleted sessions'
}

/** the name of one line of an open row (G3-A). all subagents share one line (Q3-a) */
export const usagePartLabel = (part: Pick<UsageGroupPart, 'kind' | 'subagents'>): string => {
    switch (part.kind) {
        case 'agent':
            return 'Agent'
        case 'subagent':
            return part.subagents > 1 ? `Subagents (${part.subagents})` : 'Subagent'
        case 'skill':
            return 'Skills'
        case 'compaction':
            return 'Compaction'
        case 'search':
            return 'Web search'
        default:
            return DAILY_LABELS[part.kind] ?? part.kind
    }
}

const modelName = (model: string | null, label?: string | null) =>
    label || model?.split('/').pop() || model || '-'

/** the model with the most cost, and "+1" for each other model of the row */
export const usageGroupModel = (group: UsageGroup): string =>
    `${modelName(group.model, group.modelLabel)}${group.otherModels > 0 ? ` +${group.otherModels}` : ''}`

const formatRowDate = (dateStr: string) =>
    new Date(dateStr).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    })

// own-key calls are paid by the user's provider: grey words, not an amount
const Cost: React.FC<{ ownKey: boolean; cents: number }> = ({ ownKey, cents }) =>
    ownKey ? (
        <span className="font-sans font-normal text-[#7B7A79]">Your key</span>
    ) : (
        <span className="tabular-nums font-medium text-[#D6D5C9]">${(cents / 100).toFixed(2)}</span>
    )

const UsageSessionRow: React.FC<{ group: UsageGroup }> = ({ group }) => {
    const [open, setOpen] = useState(false)
    // a row with one kind of call has nothing more to show
    const opens = group.parts.length > 1
    const title = usageGroupTitle(group)
    const toggle = () => {
        if (opens) setOpen((value) => !value)
    }
    const onKeyDown = (event: React.KeyboardEvent) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            toggle()
        }
    }
    // a cloud session's title goes to the session; the row around it opens
    const titleText =
        group.sessionId && group.canOpen ? (
            <Link
                to={`/sessions/${group.sessionId}`}
                onClick={(event) => event.stopPropagation()}
                className="hover:underline underline-offset-2"
            >
                {title}
            </Link>
        ) : (
            title
        )

    return (
        <div className="flex flex-col">
            <div
                {...(opens
                    ? {
                          role: 'button',
                          tabIndex: 0,
                          'aria-expanded': open,
                          onClick: toggle,
                          onKeyDown,
                      }
                    : {})}
                className={
                    opens
                        ? 'cursor-pointer hover:bg-white/[0.02] outline-none focus-visible:bg-white/[0.03]'
                        : ''
                }
            >
                {/* Mobile row (< lg) */}
                <div className="lg:hidden p-3.5 flex flex-col gap-1.5 text-[13px]">
                    <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[#D6D5C9] truncate">{titleText}</span>
                        <span className="shrink-0">
                            <Cost ownKey={group.ownKeyOnly} cents={group.costInCents} />
                        </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 font-sans text-[11.5px] text-[#7B7A79]">
                        <div className="flex items-center gap-1.5 min-w-0">
                            <span className="shrink-0 whitespace-nowrap">
                                {formatRowDate(group.lastAt)}
                            </span>
                            <span>•</span>
                            <span className="truncate">{usageGroupModel(group)}</span>
                        </div>
                        <span className="tabular-nums text-[#7B7A79] shrink-0">
                            {group.totalTokens.toLocaleString()} tokens
                        </span>
                    </div>
                </div>

                {/* Desktop row (>= lg) */}
                <div className="hidden lg:grid grid-cols-[130px_200px_1fr_100px_70px] items-center px-4 py-3 text-[13px]">
                    <div className="font-sans text-[13px] text-[#7B7A79]">
                        {formatRowDate(group.lastAt)}
                    </div>
                    <div className="text-[#D6D5C9] truncate pr-2 font-medium">{titleText}</div>
                    <div className="text-[#7B7A79] truncate pr-2">{usageGroupModel(group)}</div>
                    <div className="text-[#D6D5C9] tabular-nums">
                        {group.totalTokens.toLocaleString()}
                    </div>
                    <div className="text-right">
                        <Cost ownKey={group.ownKeyOnly} cents={group.costInCents} />
                    </div>
                </div>
            </div>

            {open && (
                <div className="flex flex-col pb-2 bg-white/[0.015]">
                    {group.parts.map((part) => (
                        <div
                            key={`${part.kind}:${part.model}:${part.billingSource}`}
                            className="text-[12.5px] text-[#7B7A79]"
                        >
                            <div className="lg:hidden flex items-center justify-between gap-2 px-3.5 py-1.5">
                                <span className="truncate">
                                    {usagePartLabel(part)} •{' '}
                                    {modelName(part.model, part.modelLabel)}
                                </span>
                                <span className="shrink-0 text-[12px]">
                                    <Cost
                                        ownKey={part.billingSource === 'OWN_KEY'}
                                        cents={part.costInCents}
                                    />
                                </span>
                            </div>
                            <div className="hidden lg:grid grid-cols-[130px_200px_1fr_100px_70px] items-center px-4 py-1.5">
                                <div />
                                <div className="truncate pr-2">{usagePartLabel(part)}</div>
                                <div className="truncate pr-2">
                                    {modelName(part.model, part.modelLabel)}
                                </div>
                                <div className="tabular-nums">
                                    {part.totalTokens.toLocaleString()}
                                </div>
                                <div className="text-right text-[12px]">
                                    <Cost
                                        ownKey={part.billingSource === 'OWN_KEY'}
                                        cents={part.costInCents}
                                    />
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    )
}

/** the usage list with one row for each session (G1-A, G2-A, G3-A) */
export const UsageSessionRows: React.FC<{ groups: UsageGroup[] }> = ({ groups }) => (
    <>
        {groups.map((group) => (
            <UsageSessionRow key={group.key} group={group} />
        ))}
    </>
)
