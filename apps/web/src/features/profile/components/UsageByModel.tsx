import React from 'react'

import { SettingsSectionHeading } from './SettingsPageHeader'
import { listBoxClass, listRowsClass } from './settingsStyles'

import type { UsageModel } from '@/features/billing/api/billing'

import { formatTokenCount, formatUsd } from '@/shared/lib/format'

/** "Claude Sonnet 4.5", or the id with no provider in front when the list has no name */
const modelName = (row: UsageModel) => row.modelLabel || row.model.split('/').pop() || row.model

/**
 * Usage: the spend of each model over the whole period, most first. The bar is the share of
 * the top model; a model that only ran on the user's own keys has no December cost, so its
 * bar is its tokens and its cost reads "Your key".
 */
export const UsageByModel: React.FC<{ models: UsageModel[] }> = ({ models }) => {
    const rows = models.filter((row) => row.totalTokens > 0)
    if (rows.length === 0) return null
    const topCost = Math.max(...rows.map((row) => row.costInCents))
    const topTokens = Math.max(...rows.map((row) => row.totalTokens))

    return (
        <div className="flex flex-col">
            <SettingsSectionHeading
                title="By model"
                description="What each model cost in this period."
            />
            <div className={listBoxClass}>
                <div className={listRowsClass}>
                    {rows.map((row) => {
                        const ownKeyOnly = row.costInCents <= 0
                        const share = ownKeyOnly
                            ? row.totalTokens / topTokens
                            : topCost > 0
                              ? row.costInCents / topCost
                              : 0
                        return (
                            <div
                                key={row.model}
                                className="grid grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[180px_minmax(0,1fr)_100px_70px] items-center gap-x-3 px-3.5 md:px-4 py-3 text-[13px]"
                            >
                                <span className="text-[#D6D5C9] font-medium truncate">
                                    {modelName(row)}
                                </span>
                                <div
                                    className="hidden lg:block h-1.5 rounded-full bg-[#2A2A2A]"
                                    aria-hidden="true"
                                >
                                    <div
                                        className="h-full rounded-full bg-[#87B2F4]/85"
                                        style={{ width: `${Math.max(share * 100, 2)}%` }}
                                    />
                                </div>
                                <span className="hidden lg:block text-right text-[#7B7A79] tabular-nums">
                                    {formatTokenCount(row.totalTokens)} tokens
                                </span>
                                {ownKeyOnly ? (
                                    <span className="text-right text-[#7B7A79]">Your key</span>
                                ) : (
                                    <span className="text-right font-medium text-[#D6D5C9] tabular-nums">
                                        {formatUsd(row.costInCents)}
                                    </span>
                                )}
                            </div>
                        )
                    })}
                </div>
            </div>
        </div>
    )
}
