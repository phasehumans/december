import { CREDIT_FEE_PERCENT } from '@december/shared/credit-fee'
import React, { useState } from 'react'

import { CreditsBanner } from '@/features/billing/components/CreditsBanner'
import { useBillingOverview } from '@/features/billing/hooks/useBillingData'
import {
    MAX_TOP_UP_USD,
    MIN_TOP_UP_USD,
    useRazorpayCheckout,
    type PaidTopUp,
} from '@/features/billing/hooks/useRazorpayCheckout'
import { creditPrice } from '@/features/billing/lib/creditPrice'
import { FormError, Spinner } from '@/features/connections/components/ConnectionsUi'
import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { Modal } from '@/shared/components/ui/Modal'
import { formatUsd } from '@/shared/lib/format'
import { cn } from '@/shared/lib/utils'

interface AddCreditsModalProps {
    onClose: () => void
    /** the button after a payment. a session says "Back to session" */
    doneLabel?: string
}

/** one tap amounts under the input. all are inside the top-up limits */
const QUICK_AMOUNTS = [5, 10, 25, 50]

const NOT_DIGITS = /[^0-9]/g

const wideButtonClass = cn(
    primaryButtonClass,
    // A18: 40px on phones, the height of the main button in every sheet
    'w-full h-9 max-md:h-10 text-[13px] flex items-center justify-center outline-none'
)

/**
 * Buys credits over the page the user is on (F1-A): the balance, the amount, and one bill with
 * the credits, the fee and the total (M1-A). After the payment it says what was added and the
 * new balance (A1-A).
 */
export const AddCreditsModal: React.FC<AddCreditsModalProps> = ({
    onClose,
    doneLabel = 'Done',
}) => {
    const { data: overview } = useBillingOverview()
    const usdToInrRate = overview?.usdToInrRate ?? 92.68
    const [amountStr, setAmountStr] = useState('10')
    const [paid, setPaid] = useState<PaidTopUp | null>(null)
    // the hook refreshes the balance before onPaid runs, so the page behind has the new
    // balance too
    const { startCheckout, isProcessing, error, setError } = useRazorpayCheckout({
        onPaid: setPaid,
    })

    const amountNum = parseInt(amountStr, 10)
    const isValidAmount =
        !Number.isNaN(amountNum) && amountNum >= MIN_TOP_UP_USD && amountNum <= MAX_TOP_UP_USD
    // what is wrong with the amount. a payment error is kept apart, so Pay works again after it
    const amountError =
        isValidAmount || amountStr === ''
            ? null
            : `Enter a whole number from $${MIN_TOP_UP_USD} to $${MAX_TOP_UP_USD}.`

    const handleAmountChange = (val: string) => {
        // whole dollars only: anything that is not a digit is removed
        setAmountStr(val.replace(NOT_DIGITS, '').slice(0, 4))
        setError(null)
    }

    const handlePayment = async () => {
        if (!isValidAmount || isProcessing) return
        await startCheckout(amountNum)
    }

    // the fee goes on top (#668): the total and Pay have the credits plus the fee
    const { feeUsd, totalUsd, totalInr } = creditPrice({
        amountUsd: isValidAmount ? amountNum : null,
        usdToInrRate,
    })

    if (paid) {
        return (
            <Modal
                isOpen={true}
                onClose={onClose}
                title={`${formatUsd(paid.amountUsd * 100)} added`}
                description={
                    paid.newBalance === undefined
                        ? undefined
                        : `Your balance is ${formatUsd(paid.newBalance)}.`
                }
                variant="premium"
                showLogo={false}
                sheetOnPhone
                banner={<CreditsBanner picture="added" alt="" />}
            >
                <button type="button" onClick={onClose} className={wideButtonClass} autoFocus>
                    {doneLabel}
                </button>
            </Modal>
        )
    }

    const bill = [
        { label: 'Credits', value: isValidAmount ? formatUsd(amountNum * 100) : null },
        { label: `Fee (${CREDIT_FEE_PERCENT}%)`, value: feeUsd },
        { label: 'Total', value: totalUsd },
    ]

    return (
        <Modal
            isOpen={true}
            onClose={onClose}
            title="Add credits"
            description={
                overview === undefined
                    ? undefined
                    : `Balance: ${formatUsd(overview.creditBalance ?? 0)}`
            }
            variant="premium"
            showLogo={false}
            sheetOnPhone
        >
            <form
                onSubmit={(e) => {
                    e.preventDefault()
                    // the modal is portaled, so stop the submit reaching a form behind it
                    e.stopPropagation()
                    void handlePayment()
                }}
                className="flex flex-col gap-4"
            >
                {/* amount */}
                <div className="flex items-center p-4 bg-[#191919] border border-[#242323] rounded-xl">
                    <span className="text-[#7B7A79] text-3xl font-medium mr-2 select-none">$</span>
                    <input
                        id="credit-amount-input"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        aria-label="Amount in US dollars"
                        value={amountStr}
                        onChange={(e) => handleAmountChange(e.target.value)}
                        className="w-full bg-transparent text-white text-3xl font-medium focus:outline-none placeholder-[#7B7A79] tracking-tight"
                        placeholder="10"
                        disabled={isProcessing}
                        autoComplete="off"
                        autoFocus
                    />
                </div>

                {/* quick amounts */}
                <div className="flex gap-2" role="group" aria-label="Quick amounts">
                    {QUICK_AMOUNTS.map((amount) => {
                        const isPicked = amountStr === String(amount)
                        return (
                            <button
                                key={amount}
                                type="button"
                                aria-pressed={isPicked}
                                disabled={isProcessing}
                                onClick={() => handleAmountChange(String(amount))}
                                className={cn(
                                    'btn-press flex-1 py-1.5 rounded-lg border text-[13px] font-medium text-[#D6D5C9] transition-colors cursor-pointer disabled:opacity-50',
                                    isPicked
                                        ? 'border-[#2B2A29] bg-[#2B2A29]'
                                        : 'border-[#383736] hover:bg-[#242323]'
                                )}
                            >
                                ${amount}
                            </button>
                        )
                    })}
                </div>

                <FormError>{amountError ?? error}</FormError>

                {/* the bill */}
                <dl className="flex flex-col gap-2 text-[13px] font-medium tabular-nums">
                    {bill.map(({ label, value }) => (
                        <div
                            key={label}
                            className={cn(
                                'flex justify-between',
                                label === 'Total'
                                    ? 'border-t border-[#2A2A2A] pt-2.5 mt-0.5 text-[#EDEDED]'
                                    : 'text-[#919191]'
                            )}
                        >
                            <dt>{label}</dt>
                            <dd>{value ?? '-'}</dd>
                        </div>
                    ))}
                </dl>

                <button
                    type="submit"
                    disabled={!isValidAmount || isProcessing}
                    className={wideButtonClass}
                >
                    {isProcessing ? <Spinner dark /> : `Pay ${totalInr ?? ''}`.trim()}
                </button>

                <span className="self-center text-[12px] font-medium text-[#7B7A79] select-none">
                    Secured by <span className="text-[#D6D5C9]">Razorpay</span>
                </span>
            </form>
        </Modal>
    )
}
