// one place for the short formats the pages share

/** an amount of money with its cents: "$12.50" */
export const formatUsd = (cents: number): string => `$${(cents / 100).toFixed(2)}`

/** an amount of credits: "$5", or "$2.50" when it has cents */
export const formatCredit = (cents: number): string =>
    cents % 100 === 0 ? `$${cents / 100}` : formatUsd(cents)

/** an amount in INR paise: "₹945", or "₹973.14" when it has paise */
export const formatInr = (paise: number): string =>
    `₹${(paise / 100).toLocaleString('en-IN', {
        minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
        maximumFractionDigits: 2,
    })}`

/**
 * The date of a list row (Secrets, API keys, Billing history): "Dec 6" for a date in the
 * current year, "Dec 6, 2025" for an older one. '' when the text is not a date.
 */
export const formatListDate = (iso: string, now: Date = new Date()): string => {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return ''
    return date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    })
}

/**
 * A count of tokens. Short for a menu row: "1.2M", "84k", "512". `precise` is for a page
 * of numbers (Usage): "1.23M", "84k", and the full count under ten thousand, "5,321".
 */
export const formatTokenCount = (tokens: number, options: { precise?: boolean } = {}): string => {
    const { precise = false } = options
    if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(precise ? 2 : 1)}M`
    if (tokens >= (precise ? 10_000 : 1_000)) return `${Math.round(tokens / 1_000)}k`
    return precise ? tokens.toLocaleString() : String(tokens)
}
