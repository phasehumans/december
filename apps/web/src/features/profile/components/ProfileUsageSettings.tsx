import React, { useEffect, useState } from 'react'

import { ListPager } from './ListPager'
import {
    PAGE_SUBTITLES,
    listBoxClass,
    listEmptyClass,
    listHeaderClass,
    listRowsClass,
} from './settingsStyles'
import { SettingsLoadError, SettingsPage } from './SettingsUi'
import { UsageSessionRows } from './UsageSessionRows'
import { UsageSummary, UsageSummarySkeleton } from './UsageSummary'

import type { UsageEvent } from '@/features/billing/api/billing'

import { useCreditsHistory } from '@/features/billing/hooks/useBillingData'
import {
    FIRST_PAGE,
    SPEND_DAYS,
    startOfDays,
    usageParams,
} from '@/features/billing/lib/historyRanges'
import { ChoiceGroup } from '@/features/connections/components/ConnectionsUi'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { useRememberedCount } from '@/shared/lib/rememberedCount'
import { isSkeletonPreviewActive } from '@/shared/lib/skeletonPreview'

/**
 * The name of the model of a row: the name the server found in the model list December
 * ships ("Claude Sonnet 5.5"). A model the list does not have shows its id with no provider
 * in front ("my-model" for "openrouter/my-model").
 */
export const usageModelName = (row: Pick<UsageEvent, 'model' | 'modelLabel'>): string =>
    row.modelLabel || row.model.split('/').pop() || row.model || '-'

const RANGES = ['1d', '7d', '30d', '90d'].map((range) => ({ value: range, label: range }))

const HOUR_MS = 60 * 60 * 1000

// the range moves with the clock: a new hour or day starts a new first bar
const CLOCK_TICK_MS = 60 * 1000

const NO_TOTALS = { costInCents: 0, totalTokens: 0, sessions: 0 }

export const ProfileUsageSettings: React.FC = () => {
    const [limit, setLimit] = useState<number>(FIRST_PAGE.limit)
    const [offset, setOffset] = useState<number>(FIRST_PAGE.offset)

    const [timeRange, setTimeRange] = useState<string>('30d')
    const [now, setNow] = useState(() => Date.now())

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS)
        return () => clearInterval(timer)
    }, [])

    // a new range starts at its first page
    const handleRangeChange = (range: string) => {
        setTimeRange(range)
        setOffset(0)
    }

    // the range of the quick filter, in whole bars of the chart: 1d is the hour that runs
    // now and the 23 hours before it, and 7d is today and the 6 days before it. there is no
    // end: the server ends the range at the time of each fetch, so new usage shows on a
    // refetch. the start only changes when a new hour or day starts, so the query key
    // stays the same between those times
    const periodStart = React.useMemo(() => {
        if (timeRange === '1d') {
            const start = new Date(now)
            start.setMinutes(0, 0, 0)
            return new Date(start.getTime() - 23 * HOUR_MS).toISOString()
        }
        return startOfDays(timeRange === '7d' ? 7 : timeRange === '90d' ? 90 : SPEND_DAYS, now)
    }, [timeRange, now])

    // fetch credits history with server-side pagination
    const {
        data: history,
        isLoading: isHistoryLoading,
        error,
        refetch,
    } = useCreditsHistory(usageParams({ limit, offset, periodStart }))

    // the server sums every event of the range. own-key runs are paid by the provider of
    // the user, so their cost is not in the total
    const totals = history?.totals ?? NO_TOTALS
    const sessionRows = history?.groups ?? []
    // the count of every session row of the range, not of the rows on this page
    const totalEvents = history?.total ?? 0

    // the grey rows are as many as the page opened with last time (S3). it always opens with
    // the smallest page, so a larger "Show" is not remembered
    const isFirstView = timeRange === `${SPEND_DAYS}d` && offset === 0 && limit === FIRST_PAGE.limit
    const expectedRows = useRememberedCount(
        'usage',
        isFirstView ? history?.groups?.length : undefined,
        5
    )

    const isLoading = isHistoryLoading || isSkeletonPreviewActive()

    // nothing in the range: the empty chart says so and offers a start, so no empty table
    const showsEmptyChart =
        totalEvents === 0 && totals.totalTokens === 0 && (history?.days?.length ?? 0) > 0

    const chartTitle =
        timeRange === '1d' ? 'Last 24 hours' : `Last ${timeRange.replace('d', '')} days`

    return (
        <SettingsPage title="Usage" subtitle={PAGE_SUBTITLES.usage}>
            <div className="flex flex-col gap-4">
                {/* the period. the sum of the period is the first number under it */}
                <div className="flex items-center gap-2 flex-wrap">
                    {/* quick filters: the same two-part switch as "Send with" on Account */}
                    <ChoiceGroup
                        label="Period"
                        options={RANGES}
                        value={timeRange}
                        onChange={handleRangeChange}
                    />
                </div>

                {isLoading && <UsageSummarySkeleton title={chartTitle} />}
                {!isLoading && !error && history && (
                    <UsageSummary
                        totals={totals}
                        days={history.days ?? []}
                        hours={history.hours}
                        title={chartTitle}
                    />
                )}

                {/* table / loader / error */}
                {isLoading ? (
                    expectedRows > 0 && (
                        <div className={listBoxClass}>
                            <div className={listHeaderClass}>
                                <div className="flex lg:hidden items-center justify-between">
                                    <span>Session / Date</span>
                                    <span>Tokens / Cost</span>
                                </div>
                                <div className="hidden lg:grid grid-cols-[130px_200px_1fr_100px_70px] items-center">
                                    <div>Date</div>
                                    <div>Session</div>
                                    <div>Model</div>
                                    <div>Tokens</div>
                                    <div className="text-right">Cost</div>
                                </div>
                            </div>
                            {/* Mobile skeletons (< md) */}
                            <div className="flex lg:hidden flex-col divide-y divide-[#2A2A2A]">
                                {Array.from({ length: expectedRows }).map((_, i) => (
                                    <div key={i} className="p-3.5 flex flex-col gap-2">
                                        <div className="flex items-center justify-between">
                                            <Skeleton className="h-4 w-28 bg-white/[0.05] rounded" />
                                            <Skeleton className="h-3.5 w-12 bg-white/[0.03] rounded" />
                                        </div>
                                        <Skeleton className="h-3 w-40 bg-white/[0.03] rounded" />
                                    </div>
                                ))}
                            </div>
                            {/* Desktop skeletons (>= md) */}
                            <div className="hidden lg:flex flex-col divide-y divide-[#2A2A2A]">
                                {Array.from({ length: expectedRows }).map((_, i) => (
                                    <div
                                        key={i}
                                        className="grid grid-cols-[130px_200px_1fr_100px_70px] items-center min-h-[43.5px] py-3 px-4"
                                    >
                                        <div className="pr-4">
                                            <Skeleton className="h-3.5 w-20 bg-white/[0.05] rounded" />
                                        </div>
                                        <div className="pr-4">
                                            <Skeleton className="h-3.5 w-24 bg-white/[0.03] rounded" />
                                        </div>
                                        <div className="pr-4">
                                            <Skeleton className="h-3.5 w-20 bg-white/[0.03] rounded" />
                                        </div>
                                        <div className="pr-4">
                                            <Skeleton className="h-3.5 w-14 bg-white/[0.03] rounded" />
                                        </div>
                                        <div className="flex justify-end pr-1">
                                            <Skeleton className="h-3.5 w-10 bg-white/[0.05] rounded" />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )
                ) : error ? (
                    <SettingsLoadError
                        title="Could not load usage"
                        onRetry={() => void refetch()}
                    />
                ) : showsEmptyChart ? null : (
                    <div className={listBoxClass}>
                        {/* Table Header: the same band as the Secrets list */}
                        <div className={listHeaderClass}>
                            {/* Mobile Header (< md) */}
                            <div className="flex lg:hidden items-center justify-between">
                                <span>Session / Date</span>
                                <span>Tokens / Cost</span>
                            </div>

                            {/* Desktop Header (>= md) */}
                            <div className="hidden lg:grid grid-cols-[130px_200px_1fr_100px_70px] items-center">
                                <div>Date</div>
                                <div>Session</div>
                                <div>Model</div>
                                <div>Tokens</div>
                                <div className="text-right">Cost</div>
                            </div>
                        </div>

                        {/* Table Body */}
                        {sessionRows.length === 0 ? (
                            <div className={listEmptyClass}>No usage in this period</div>
                        ) : (
                            <div className={listRowsClass}>
                                <UsageSessionRows groups={sessionRows} />
                            </div>
                        )}
                    </div>
                )}

                {/* footer: "Show 10" and the pager. phones have only the pager, with a second page */}
                <ListPager
                    total={totalEvents}
                    limit={limit}
                    offset={offset}
                    onOffsetChange={setOffset}
                    onLimitChange={(next) => {
                        setLimit(next)
                        setOffset(0)
                    }}
                    className="-mt-1"
                />
            </div>
        </SettingsPage>
    )
}
