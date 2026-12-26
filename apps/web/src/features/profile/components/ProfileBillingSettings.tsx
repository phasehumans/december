import { useQuery } from '@tanstack/react-query'
import React, { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { AddCreditsModal } from './AddCreditsModal'
import { BillingLimitsSection } from './BillingSections'
import { FreeCreditsSection } from './FreeCreditsSection'
import { ListPager } from './ListPager'
import { ProfileBillingHistorySkeleton, ProfileBillingSkeleton } from './ProfileSettingsSkeleton'
import {
    PAGE_SUBTITLES,
    blueButtonClass,
    listBoxClass,
    listHeaderClass,
    listRowNoteClass,
    listRowTitleClass,
    listRowsClass,
    textLinkClass,
} from './settingsStyles'
import {
    SettingsEmptyArt,
    SettingsLoadError,
    SettingsLoadErrorRow,
    SettingsPage,
    SettingsSection,
} from './SettingsUi'

import { billingAPI, type BillingTransaction } from '@/features/billing/api/billing'
import {
    useBillingOverview,
    useBillingTransactions,
    useCreditsHistory,
} from '@/features/billing/hooks/useBillingData'
import { profileAPI } from '@/features/profile/api/profile'
import { ErrorAlert } from '@/shared/components/ui/ErrorAlert'
import { downloadBlob } from '@/shared/lib/downloadBlob'
import { formatListDate, formatUsd } from '@/shared/lib/format'
import { isSkeletonPreviewActive } from '@/shared/lib/skeletonPreview'
import { cn } from '@/shared/lib/utils'

interface ProfileBillingSettingsProps {
    profile?: {
        name: string
        email: string
    }
}

/** "$12.50", and "-$0.40" for a balance under zero (a run can take a little more than is left) */
const formatMoney = formatUsd

/** "+$10.00" for credits in, "-$5.00" for credits an admin took out */
const formatChange = (cents: number) => `${cents < 0 ? '-' : '+'}${formatMoney(Math.abs(cents))}`

const DETAILS: Record<BillingTransaction['kind'], string> = {
    payment: 'Card or UPI',
    grant: 'Free credits',
    adjustment: 'Credit change',
    referral: 'Referral',
    code: 'Code',
}

const detailsOf = (tx: BillingTransaction) =>
    tx.kind === 'code' && tx.code ? `Code ${tx.code}` : DETAILS[tx.kind]

// done is the normal case, so it is grey: only a failure has a colour
const STATUS = {
    SUCCESS: { label: 'Paid', color: 'text-[#9A9998]' },
    FAILED: { label: 'Failed', color: 'text-[#F87171]' },
} as const

const statusOf = (tx: BillingTransaction) =>
    tx.status === 'FAILED'
        ? STATUS.FAILED
        : { ...STATUS.SUCCESS, label: tx.kind === 'payment' ? 'Paid' : 'Added' }

const SPEND_DAYS = 30

/**
 * One grey line under the balance: what the last 30 days cost on December credits, with a
 * link to Usage. Nothing while it loads, when it fails, or when nothing was spent.
 */
const RecentSpend: React.FC = () => {
    const navigate = useNavigate()
    // from the start of the day 29 days ago, like the 30d range on Usage
    const periodStart = useMemo(() => {
        const start = new Date()
        start.setHours(0, 0, 0, 0)
        start.setDate(start.getDate() - (SPEND_DAYS - 1))
        return start.toISOString()
    }, [])
    const { data } = useCreditsHistory({ limit: 1, offset: 0, periodStart })
    const spent = data?.totals?.costInCents ?? 0
    if (spent <= 0) return null
    return (
        <span className="mt-1.5 text-[12.5px] text-[#9A9998]">
            {formatMoney(spent)} spent in the last {SPEND_DAYS} days ·{' '}
            <button
                type="button"
                onClick={() => navigate('/settings/usage')}
                className={textLinkClass}
            >
                Usage
            </button>
        </span>
    )
}

// one grid for the header band and the rows on desktop (1024px and wider: a narrower
// page has no room for five columns and uses the phone rows). no plain "grid": with "hidden" in
// the same cn() call, tailwind-merge would keep only one of the two
const historyGridClass = 'hidden lg:grid grid-cols-[120px_1fr_80px_100px_64px] gap-3 items-center'

const HistoryHeader: React.FC = () => (
    <div className={listHeaderClass}>
        <div className="flex lg:hidden items-center justify-between">
            <span>Details / Date</span>
            <span>Amount</span>
        </div>
        <div className={historyGridClass}>
            <div>Date</div>
            <div>Details</div>
            <div>Status</div>
            <div className="text-right">Amount</div>
            <div className="text-right">Receipt</div>
        </div>
    </div>
)

/**
 * Payments, free credits, referral credits and credit changes, one page at a time from the
 * server. Phones get two lines for each row, so the list never scrolls sideways.
 */
const BillingHistory: React.FC = () => {
    const [limit, setLimit] = useState(10)
    const [offset, setOffset] = useState(0)
    const { data, isLoading, error, refetch } = useBillingTransactions({ limit, offset })
    const [receiptLoadingId, setReceiptLoadingId] = useState<string | null>(null)
    const [receiptError, setReceiptError] = useState<string | null>(null)

    // the receipt is fetched, not linked: the request needs the sign-in of the user
    const handleDownloadReceipt = async (tx: BillingTransaction) => {
        if (receiptLoadingId) return
        setReceiptError(null)
        setReceiptLoadingId(tx.id)
        try {
            const receipt = await billingAPI.downloadReceipt(tx.id)
            const day = new Date(tx.createdAt)
            const fallbackName = `december-receipt-${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}.pdf`
            downloadBlob(receipt.blob, receipt.fileName ?? fallbackName)
        } catch (err) {
            console.error('Failed to download the receipt:', err)
            setReceiptError('The receipt did not download. Try again.')
        } finally {
            setReceiptLoadingId(null)
        }
    }

    const items = data?.items ?? []
    const total = data?.total ?? 0

    const receiptButton = (tx: BillingTransaction) => (
        <button
            type="button"
            onClick={() => void handleDownloadReceipt(tx)}
            disabled={receiptLoadingId === tx.id}
            aria-label={`Download the receipt of ${formatListDate(tx.createdAt)}`}
            className={textLinkClass}
        >
            PDF
        </button>
    )

    return (
        <SettingsSection title="History" description="Payments and credits added." bare>
            <div className={listBoxClass}>
                <HistoryHeader />
                {isLoading ? (
                    <div className="px-3.5 md:px-4">
                        <ProfileBillingHistorySkeleton />
                    </div>
                ) : error ? (
                    <SettingsLoadErrorRow
                        text="Could not load the history"
                        onRetry={() => void refetch()}
                    />
                ) : items.length === 0 ? (
                    <SettingsEmptyArt art="payments" title="No payments yet" />
                ) : (
                    <div className={listRowsClass}>
                        {items.map((tx) => {
                            const status = statusOf(tx)
                            const day = formatListDate(tx.createdAt)
                            const amountClass =
                                tx.status === 'FAILED'
                                    ? 'text-[#7B7A79] line-through'
                                    : 'text-[#D6D5C9]'
                            return (
                                <div
                                    key={tx.id}
                                    data-testid="history-row"
                                    className="px-3.5 md:px-4 py-3 text-[13px]"
                                >
                                    {/* phones: details and amount, then date, status and PDF */}
                                    <div className="lg:hidden flex flex-col gap-1 min-w-0">
                                        <div className="flex items-center justify-between gap-3">
                                            <span className={listRowTitleClass}>
                                                {detailsOf(tx)}
                                            </span>
                                            <span
                                                className={cn(
                                                    'tabular-nums font-medium shrink-0',
                                                    amountClass
                                                )}
                                            >
                                                {formatChange(tx.amountInCents)}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between gap-3">
                                            <span className={listRowNoteClass}>
                                                {day} ·{' '}
                                                <span className={cn('font-medium', status.color)}>
                                                    {status.label}
                                                </span>
                                            </span>
                                            {tx.hasReceipt && (
                                                <span className="shrink-0 text-[12px]">
                                                    {receiptButton(tx)}
                                                </span>
                                            )}
                                        </div>
                                    </div>

                                    {/* desktop: one row of the grid */}
                                    <div className={historyGridClass}>
                                        <div className="text-[#7B7A79] truncate">{day}</div>
                                        <div className={listRowTitleClass} title={detailsOf(tx)}>
                                            {detailsOf(tx)}
                                        </div>
                                        <div className={cn('font-medium', status.color)}>
                                            {status.label}
                                        </div>
                                        <div
                                            className={cn(
                                                'text-right tabular-nums font-medium',
                                                amountClass
                                            )}
                                        >
                                            {formatChange(tx.amountInCents)}
                                        </div>
                                        <div className="text-right text-[#7B7A79]">
                                            {tx.hasReceipt ? receiptButton(tx) : null}
                                        </div>
                                    </div>
                                </div>
                            )
                        })}
                    </div>
                )}
            </div>
            <ListPager
                total={total}
                limit={limit}
                offset={offset}
                onOffsetChange={setOffset}
                onLimitChange={(next) => {
                    setLimit(next)
                    setOffset(0)
                }}
            />
            <ErrorAlert message={receiptError} onClear={() => setReceiptError(null)} />
        </SettingsSection>
    )
}

export const ProfileBillingSettings: React.FC<ProfileBillingSettingsProps> = (props) => {
    const { profile: propProfile } = props
    // no value is read here: the query only loads the profile when the page gets none
    useQuery({
        queryKey: ['profile'],
        queryFn: profileAPI.getProfile,
        enabled: !propProfile,
    })

    const {
        data: overview,
        isLoading: isOverviewLoading,
        error: overviewError,
        refetch: refetchOverview,
    } = useBillingOverview()

    const [showAddCreditsModal, setShowAddCreditsModal] = useState(false)

    if (isOverviewLoading || isSkeletonPreviewActive()) {
        return (
            <>
                {/* E5: the two sections load beside the balance and hold their place in grey,
                    so History is in its final place from the start */}
                <ProfileBillingSkeleton
                    onAddCredits={() => setShowAddCreditsModal(true)}
                    middle={
                        <>
                            <FreeCreditsSection />
                            <BillingLimitsSection />
                        </>
                    }
                />
                {showAddCreditsModal && (
                    <AddCreditsModal onClose={() => setShowAddCreditsModal(false)} />
                )}
            </>
        )
    }

    if (overviewError || !overview) {
        return (
            <SettingsPage title="Billing" subtitle={PAGE_SUBTITLES.billing}>
                <SettingsLoadError
                    title="Could not load billing"
                    onRetry={() => void refetchOverview()}
                />
            </SettingsPage>
        )
    }

    const balance = overview.creditBalance ?? 0

    return (
        <>
            <SettingsPage title="Billing" subtitle={PAGE_SUBTITLES.billing}>
                {/* credits: a section like the ones on Account. the balance and its button
                    are one box on desktop and on phones */}
                <SettingsSection title="Credits" description="Your balance, and how to add to it.">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-1">
                        <div className="flex flex-col gap-1 min-w-0">
                            <span className="text-[12px] font-medium text-[#7B7A79]">Balance</span>
                            <span
                                data-testid="credit-balance"
                                className={cn(
                                    'text-[24px] sm:text-[28px] font-medium tabular-nums leading-none tracking-[-0.02em] truncate',
                                    balance < 0 ? 'text-[#F87171]' : 'text-[#D6D5C9]'
                                )}
                            >
                                {formatMoney(balance)}
                            </span>
                            <RecentSpend />
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowAddCreditsModal(true)}
                            className={`${blueButtonClass} w-full sm:w-auto text-center`}
                        >
                            Add credits
                        </button>
                    </div>
                </SettingsSection>

                <FreeCreditsSection />

                <BillingLimitsSection />

                <BillingHistory />
            </SettingsPage>

            {showAddCreditsModal && (
                <AddCreditsModal onClose={() => setShowAddCreditsModal(false)} />
            )}
        </>
    )
}
