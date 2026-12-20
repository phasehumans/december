import React, { useEffect, useState } from 'react'

import { ListPager } from './ListPager'
import {
    PAGE_SUBTITLES,
    listBoxClass,
    listEmptyClass,
    listHeaderClass,
    listRowsClass,
    toolbarOutlineButtonClass,
} from './settingsStyles'
import { SettingsPage } from './SettingsUi'
import { UsageSessionRows } from './UsageSessionRows'
import { UsageSummary } from './UsageSummary'

import type { UsageEvent } from '@/features/billing/api/billing'

import { billingAPI } from '@/features/billing/api/billing'
import { useCreditsHistory } from '@/features/billing/hooks/useBillingData'
import { ChoiceGroup } from '@/features/connections/components/ConnectionsUi'
import { ErrorAlert } from '@/shared/components/ui/ErrorAlert'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { downloadBlob } from '@/shared/lib/downloadBlob'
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

/** the time zone of the browser: the days and hours of the chart are in it */
const browserTimezone = (): string | undefined => {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
    } catch {
        // Intentionally swallowed: with no time zone the server uses the saved one
        return undefined
    }
}

export const ProfileUsageSettings: React.FC = () => {
    const [limit, setLimit] = useState(10)
    const [offset, setOffset] = useState(0)

    const [timeRange, setTimeRange] = useState<string>('30d')
    const [now, setNow] = useState(() => Date.now())

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS)
        return () => clearInterval(timer)
    }, [])

    const [exporting, setExporting] = useState(false)
    const [exportError, setExportError] = useState<string | null>(null)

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
    const activeDateRange = React.useMemo(() => {
        let start = new Date(now)
        if (timeRange === '1d') {
            start.setMinutes(0, 0, 0)
            start = new Date(start.getTime() - 23 * HOUR_MS)
        } else {
            const days = timeRange === '7d' ? 7 : timeRange === '90d' ? 90 : 30
            start.setHours(0, 0, 0, 0)
            start.setDate(start.getDate() - (days - 1))
        }

        return {
            start: start.toISOString(),
            timezone: browserTimezone(),
        }
    }, [timeRange, now])

    // fetch credits history with server-side pagination
    const {
        data: history,
        isLoading: isHistoryLoading,
        error,
    } = useCreditsHistory({
        limit,
        offset,
        periodStart: activeDateRange.start,
        timezone: activeDateRange.timezone,
        // one row for each session, not one for each model call (G1-A)
        group: 'session',
    })

    // the server sums every event of the range. own-key runs are paid by the provider of
    // the user, so their cost is not in the total
    const totals = history?.totals ?? NO_TOTALS
    const sessionRows = history?.groups ?? []
    // the count of every session row of the range, not of the rows on this page
    const totalEvents = history?.total ?? 0

    const isLoading = isHistoryLoading || isSkeletonPreviewActive()

    // every event of the range as csv; the file is fetched, so the sign-in goes with it
    const handleExport = async () => {
        if (exporting) return
        setExportError(null)
        setExporting(true)
        try {
            const file = await billingAPI.exportUsage({ periodStart: activeDateRange.start })
            downloadBlob(file.blob, file.fileName ?? `december-usage-${timeRange}.csv`)
        } catch (err) {
            console.error('Failed to export usage:', err)
            setExportError('The export did not download. Try again.')
        } finally {
            setExporting(false)
        }
    }
    // nothing in the range: the empty chart says so and offers a start, so no empty table
    const showsEmptyChart =
        totalEvents === 0 && totals.totalTokens === 0 && (history?.days?.length ?? 0) > 0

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
                    {totalEvents > 0 && (
                        <button
                            type="button"
                            onClick={() => void handleExport()}
                            disabled={exporting}
                            className={`ml-auto ${toolbarOutlineButtonClass} disabled:opacity-50 disabled:cursor-default`}
                        >
                            {exporting ? 'Exporting…' : 'Export CSV'}
                        </button>
                    )}
                </div>
                {exportError && <ErrorAlert message={exportError} />}

                {!isLoading && !error && history && (
                    <UsageSummary
                        totals={totals}
                        days={history.days ?? []}
                        hours={history.hours}
                        title={
                            timeRange === '1d'
                                ? 'Last 24 hours'
                                : `Last ${timeRange.replace('d', '')} days`
                        }
                    />
                )}

                {/* table / loader / error */}
                {isLoading ? (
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
                            {Array.from({ length: 5 }).map((_, i) => (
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
                            {Array.from({ length: 6 }).map((_, i) => (
                                <div
                                    key={i}
                                    className="grid grid-cols-[130px_200px_1fr_100px_70px] items-center py-3 px-4"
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
                ) : error ? (
                    <>
                        <p className="text-[13px] text-[#7B7A79]">
                            Usage did not load. Reload the page to try again.
                        </p>
                        <ErrorAlert message={(error as any)?.message || 'Usage did not load'} />
                    </>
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
