import { CREDIT_FEE_PERCENT, creditPayment } from '@december/shared/credit-fee'

import { formatInr, formatUsd } from '@/shared/lib/format'

/**
 * What a credit payment costs, as the Add credits dialog and onboarding show it before the
 * payment (#668): the fee, and the total with the fee in USD and in INR. The numbers
 * come from the function the server orders with, so at the same rate the total here is the
 * amount Razorpay charges. `amountUsd` is null when there is no amount to pay yet.
 */
export const creditPrice = (data: { amountUsd: number | null; usdToInrRate: number }) => {
    const { amountUsd, usdToInrRate } = data
    if (amountUsd === null) {
        return {
            feeLine: `Includes a ${CREDIT_FEE_PERCENT}% fee`,
            feeUsd: null,
            totalUsd: null,
            totalInr: null,
        }
    }
    const { feeInCents, totalInCents, amountInPaise } = creditPayment({
        creditInCents: amountUsd * 100,
        usdToInrRate,
    })
    return {
        feeLine: `Includes a ${CREDIT_FEE_PERCENT}% fee (${formatUsd(feeInCents)})`,
        feeUsd: formatUsd(feeInCents),
        totalUsd: formatUsd(totalInCents),
        totalInr: formatInr(amountInPaise),
    }
}
