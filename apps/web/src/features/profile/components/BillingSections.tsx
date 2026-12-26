import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import {
    ButtonSkeleton,
    SettingsInput,
    SettingsRow,
    SettingsSection,
    SkeletonWords,
    outlineButtonClass,
} from './SettingsUi'

import { billingAPI, type SpendLimits } from '@/features/billing/api/billing'
import { billingQueryKeys } from '@/features/billing/hooks/useBillingData'
import { Switch } from '@/features/connections/components/ConnectionsUi'
import { ErrorAlert } from '@/shared/components/ui/ErrorAlert'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { formatCredit } from '@/shared/lib/format'

const LIMIT_ROWS = [
    { field: 'lowBalanceAlertCents', label: 'Warn me below', offAmount: '1' },
    { field: 'sessionLimitCents', label: 'Pause a session at', offAmount: '5' },
    { field: 'dayLimitCents', label: 'Pause all at a day total of', offAmount: '10' },
] as const

const LIMITS_SAVE_KEY = ['billing-limits-save'] as const
const LIMITS_TITLE = 'Limits'
const LIMITS_DESCRIPTION = 'Get a warning or a pause before credits run out.'

/** E5: the Limits section while it loads: three grey rows of the final height */
export const BillingLimitsSkeleton: React.FC = () => (
    <SettingsSection title={LIMITS_TITLE} description={LIMITS_DESCRIPTION}>
        {LIMIT_ROWS.map((row) => (
            <SettingsRow key={row.field} label={<SkeletonWords>{row.label}</SkeletonWords>}>
                <Skeleton className="h-[33.5px] w-[76px] rounded-lg bg-white/[0.03]" />
                <Skeleton className="h-5 w-9 rounded-full bg-white/[0.03]" />
            </SettingsRow>
        ))}
    </SettingsSection>
)

const referralLabel = (amount: string, minTopUp: string) =>
    `Invite a friend. You both get ${amount} when they first add ${minTopUp} or more.`

const ReferralRowSkeleton: React.FC = () => (
    <SettingsRow label={<SkeletonWords>{referralLabel('$5', '$5')}</SkeletonWords>}>
        <Skeleton className="h-3.5 w-[165px] max-w-[38vw] rounded bg-white/[0.03]" />
        <ButtonSkeleton className="w-[91px] md:w-[82px]" />
    </SettingsRow>
)

const FREE_CREDITS_TITLE = 'Free credits'
const FREE_CREDITS_DESCRIPTION = 'Credits to try December, and to share.'

/** E5: the Free credits section while it loads: its two rows in grey, at the final height */
export const BillingFreeCreditsSkeleton: React.FC<{ amount?: string }> = ({ amount = '$5' }) => (
    <SettingsSection title={FREE_CREDITS_TITLE} description={FREE_CREDITS_DESCRIPTION}>
        <SettingsRow label={<SkeletonWords>{`${amount} in credits, once`}</SkeletonWords>}>
            <ButtonSkeleton className="w-[112px] md:w-[95px]" />
        </SettingsRow>
        <ReferralRowSkeleton />
    </SettingsSection>
)

// the server takes $1 to $1000 for each amount
const MAX_LIMIT_DOLLARS = 1000

/** the cents of a whole-dollar amount the server takes, or null */
const toLimitCents = (dollars: string): number | null => {
    const amount = Number(dollars)
    if (!Number.isInteger(amount) || amount < 1 || amount > MAX_LIMIT_DOLLARS) return null
    return amount * 100
}

/**
 * One limit: an amount in whole dollars and a switch (N4-A). The switch saves the amount
 * (on) or null (off). A new amount is saved when the box loses focus or on Enter.
 */
const LimitRow: React.FC<{
    label: string
    /** the saved amount in cents; null is off */
    cents: number | null
    /** the amount in dollars the box shows while the limit is off */
    offAmount: string
    onSave: (cents: number | null) => void
}> = ({ label, cents, offAmount, onSave }) => {
    const savedAmount = cents === null ? null : String(Math.round(cents / 100))
    const [amount, setAmount] = React.useState(savedAmount ?? offAmount)
    // the server answered with a new amount: the box shows it
    React.useEffect(() => {
        if (savedAmount !== null) setAmount(savedAmount)
    }, [savedAmount])

    const saveAmount = () => {
        const next = toLimitCents(amount)
        if (next === null) {
            setAmount(savedAmount ?? offAmount)
            return
        }
        if (cents !== null && next !== cents) onSave(next)
    }

    return (
        <SettingsRow label={label}>
            {/* a limit that is off has a dim amount: it still takes a new number */}
            <div
                className={cents === null ? 'opacity-50' : undefined}
                onBlur={saveAmount}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') saveAmount()
                }}
            >
                <SettingsInput
                    label={`${label}, in dollars`}
                    value={amount}
                    onChange={(value) => setAmount(value.replace(/[^\d]/g, '').slice(0, 4))}
                    prefix="$"
                    className="w-[76px] tabular-nums"
                />
            </div>
            <Switch
                label={label}
                checked={cents !== null}
                onChange={(on) =>
                    onSave(on ? (toLimitCents(amount) ?? toLimitCents(offAmount)) : null)
                }
            />
        </SettingsRow>
    )
}

/**
 * Limits on Billing (N4-A, #638): the low balance alert, the limit for one session and the
 * limit for one day. The values are the user's own, read from and saved to the server.
 */
export const BillingLimitsSection: React.FC = () => {
    const queryClient = useQueryClient()
    const { data: limits, isLoading } = useQuery({
        queryKey: billingQueryKeys.limits,
        queryFn: billingAPI.getLimits,
        staleTime: 60 * 1000,
        retry: false,
    })
    const [saveError, setSaveError] = React.useState<string | null>(null)
    const save = useMutation({
        mutationKey: LIMITS_SAVE_KEY,
        mutationFn: (change: Partial<SpendLimits>) => billingAPI.updateLimits(change),
        // E6: the switch moves at once and nothing dims, as on the Computer page
        onMutate: async (change) => {
            setSaveError(null)
            await queryClient.cancelQueries({ queryKey: billingQueryKeys.limits })
            const previous = queryClient.getQueryData<SpendLimits>(billingQueryKeys.limits)
            if (previous) {
                queryClient.setQueryData(billingQueryKeys.limits, { ...previous, ...change })
            }
            return { previous }
        },
        // with a second save on its way, its answer is the one to show
        onSuccess: (saved) => {
            if (queryClient.isMutating({ mutationKey: LIMITS_SAVE_KEY }) <= 1) {
                queryClient.setQueryData(billingQueryKeys.limits, saved)
            }
        },
        // the rows go back to what the server has, and the user is told
        onError: (_error, _change, context) => {
            if (context?.previous) {
                queryClient.setQueryData(billingQueryKeys.limits, context.previous)
            }
            setSaveError('The limit did not save. Try again.')
            void queryClient.invalidateQueries({ queryKey: billingQueryKeys.limits })
        },
    })

    if (isLoading) return <BillingLimitsSkeleton />
    if (!limits) return null

    return (
        <SettingsSection title={LIMITS_TITLE} description={LIMITS_DESCRIPTION}>
            {LIMIT_ROWS.map((row) => (
                <LimitRow
                    key={row.field}
                    label={row.label}
                    cents={limits[row.field]}
                    offAmount={row.offAmount}
                    onSave={(cents) => save.mutate({ [row.field]: cents })}
                />
            ))}
            <ErrorAlert message={saveError} onClear={() => setSaveError(null)} />
        </SettingsSection>
    )
}

/**
 * "Invite a friend", a row of the Free credits box, under the $5 request. The link and the
 * amount come from the server. With no answer from the server there is no row. On phones
 * the link and the button go under the label, and a long link is cut short.
 */
export const ReferralRow: React.FC = () => {
    const [isCopied, setIsCopied] = React.useState(false)
    const { data: referral, isLoading } = useQuery({
        queryKey: billingQueryKeys.referral,
        queryFn: billingAPI.getReferral,
        staleTime: 60 * 1000,
        retry: false,
    })

    if (isLoading) return <ReferralRowSkeleton />
    if (!referral) return null

    const copy = () => {
        void navigator.clipboard
            .writeText(referral.link)
            .then(() => {
                setIsCopied(true)
                window.setTimeout(() => setIsCopied(false), 1500)
            })
            .catch(() => {
                // Intentionally swallowed: the browser refused the clipboard, nothing to undo
            })
    }

    // the rule is in the label: no helper line under the row
    return (
        <SettingsRow
            label={referralLabel(
                formatCredit(referral.amountInCents),
                formatCredit(referral.minTopUpInCents)
            )}
        >
            <span className="min-w-0 truncate text-[12.5px] text-[#7B7A79] select-all">
                {referral.link.replace(/^https?:\/\//, '')}
            </span>
            <button type="button" onClick={copy} className={outlineButtonClass}>
                {isCopied ? 'Copied' : 'Copy link'}
            </button>
        </SettingsRow>
    )
}
