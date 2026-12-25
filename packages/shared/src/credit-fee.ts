/**
 * The fee on a credit payment (#668). The fee goes on top: the wallet gets the full amount
 * the user picked, and the payment is that amount plus the fee. The server and the web both
 * read this file, so the amount the web shows is the amount the server orders. Own keys,
 * free credits, redeem codes and referral credits have no fee.
 */

/** the fee, as a percent of the credit amount */
export const CREDIT_FEE_PERCENT = 5

/** the fee for a credit amount, in whole cents: rounded to the nearest cent */
export const creditFeeInCents = (creditInCents: number): number =>
    Math.round((creditInCents * CREDIT_FEE_PERCENT) / 100)

/** the INR paise for an amount in USD cents at a rate (the INR for one USD), in whole paise */
export const toPaise = (amountInCents: number, usdToInrRate: number): number =>
    Math.round(amountInCents * usdToInrRate)

/**
 * What one credit payment charges: the fee and the total in USD cents, and the INR paise of
 * the Razorpay order. The only place that rounds: the fee to a whole cent, then the total to
 * a whole paisa. The credits and the fee are never changed to paise apart.
 */
export const creditPayment = (data: { creditInCents: number; usdToInrRate: number }) => {
    const { creditInCents, usdToInrRate } = data
    const feeInCents = creditFeeInCents(creditInCents)
    const totalInCents = creditInCents + feeInCents
    return { feeInCents, totalInCents, amountInPaise: toPaise(totalInCents, usdToInrRate) }
}
