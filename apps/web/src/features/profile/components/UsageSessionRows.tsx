import React, { useState } from 'react'

import type { UsageGroup, UsageGroupPart } from '@/features/billing/api/billing'

import { Rows, SubHeading, type Row } from '@/features/preview/components/SessionInsightsModal'
import { Modal } from '@/shared/components/ui/Modal'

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

const UsageSessionRow: React.FC<{ group: UsageGroup; onOpen: (group: UsageGroup) => void }> = ({
    group,
    onOpen,
}) => {
    const title = usageGroupTitle(group)
    const onKeyDown = (event: React.KeyboardEvent) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onOpen(group)
        }
    }

    return (
        <div
            role="button"
            tabIndex={0}
            aria-haspopup="dialog"
            onClick={() => onOpen(group)}
            onKeyDown={onKeyDown}
            className="cursor-pointer hover:bg-white/[0.02] outline-none focus-visible:bg-white/[0.03]"
        >
            {/* Mobile row (< lg) */}
            <div className="lg:hidden p-3.5 flex flex-col gap-1.5 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#D6D5C9] truncate">{title}</span>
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
                <div className="text-[#D6D5C9] truncate pr-2 font-medium">{title}</div>
                <div className="text-[#7B7A79] truncate pr-2">{usageGroupModel(group)}</div>
                <div className="text-[#D6D5C9] tabular-nums">
                    {group.totalTokens.toLocaleString()}
                </div>
                <div className="text-right">
                    <Cost ownKey={group.ownKeyOnly} cents={group.costInCents} />
                </div>
            </div>
        </div>
    )
}

const plural = (count: number, word: string) =>
    `${count.toLocaleString()} ${count === 1 ? word : `${word}s`}`

/**
 * The usage of one row, in the Session insights look: the sums, then one line for each
 * kind of call and model. A row of December credits shows its cost; own-key calls say so.
 */
export const UsageRowModal: React.FC<{ group: UsageGroup | null; onClose: () => void }> = ({
    group,
    onClose,
}) => {
    // the last row stays drawn while the dialog closes
    const [shown, setShown] = useState<UsageGroup | null>(group)
    React.useEffect(() => {
        if (group) setShown(group)
    }, [group])

    const summary: Row[] = []
    const parts: Row[] = []
    if (shown) {
        const inputTokens = shown.parts.reduce((sum, part) => sum + part.inputTokens, 0)
        const outputTokens = shown.parts.reduce((sum, part) => sum + part.outputTokens, 0)
        const models = new Map<string, string>()
        for (const part of shown.parts) {
            models.set(part.model, modelName(part.model, part.modelLabel))
        }
        if (models.size === 0 && shown.model) {
            models.set(shown.model, modelName(shown.model, shown.modelLabel))
        }
        summary.push({ key: 'date', label: 'Last call', value: formatRowDate(shown.lastAt) })
        if (models.size > 0) {
            summary.push({
                key: 'models',
                label: models.size > 1 ? 'Models' : 'Model',
                value: [...models.values()].join(', '),
            })
        }
        summary.push({
            key: 'tokens',
            label: 'Tokens',
            value:
                shown.parts.length > 0
                    ? `${inputTokens.toLocaleString()} in · ${outputTokens.toLocaleString()} out`
                    : shown.totalTokens.toLocaleString(),
        })
        summary.push({ key: 'calls', label: 'Requests', value: shown.calls.toLocaleString() })
        summary.push({
            key: 'cost',
            label: 'Credits used',
            value: shown.ownKeyOnly
                ? 'None (your key)'
                : `$${(shown.costInCents / 100).toFixed(2)}`,
        })

        for (const part of shown.parts) {
            const ownKey = part.billingSource === 'OWN_KEY'
            parts.push({
                key: `${part.kind}:${part.model}:${part.billingSource}`,
                label: usagePartLabel(part),
                value: (
                    <div className="flex flex-col">
                        <div className="flex justify-between gap-3">
                            <span className="min-w-0 truncate">
                                {modelName(part.model, part.modelLabel)}
                            </span>
                            <span className="shrink-0 tabular-nums text-[#8F8E8D]">
                                {ownKey ? 'Your key' : `$${(part.costInCents / 100).toFixed(2)}`}
                            </span>
                        </div>
                        <span className="tabular-nums text-[12px] text-[#7B7A79]">
                            {part.inputTokens.toLocaleString()} in ·{' '}
                            {part.outputTokens.toLocaleString()} out · {plural(part.calls, 'call')}
                        </span>
                    </div>
                ),
            })
        }
    }

    return (
        <Modal
            isOpen={Boolean(group)}
            onClose={onClose}
            title="Usage"
            description={shown ? usageGroupTitle(shown) : undefined}
            variant="premium"
            showLogo={false}
            maxWidth="max-w-[520px]"
            sheetOnPhone
            // centered in the settings page, beside its 200px sidebar (and the 8px frame)
            overlayClassName="md:pl-[calc(208px+1rem)]"
        >
            <div className="flex flex-col">
                <SubHeading first>Summary</SubHeading>
                <Rows label="Summary" rows={summary} />
                {parts.length > 0 && (
                    <>
                        <SubHeading>Calls</SubHeading>
                        <Rows label="Calls" rows={parts} />
                    </>
                )}
            </div>
        </Modal>
    )
}

/** the usage list with one row for each session (G1-A, G2-A, G3-A) */
export const UsageSessionRows: React.FC<{ groups: UsageGroup[] }> = ({ groups }) => {
    // a row opens its usage in a dialog, like Session insights, not inside the list
    const [openGroup, setOpenGroup] = useState<UsageGroup | null>(null)
    return (
        <>
            {groups.map((group) => (
                <UsageSessionRow key={group.key} group={group} onOpen={setOpenGroup} />
            ))}
            <UsageRowModal group={openGroup} onClose={() => setOpenGroup(null)} />
        </>
    )
}
