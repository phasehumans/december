// one place for the short formats the pages share

/** an amount of money with its cents: "$12.50", or "-$2.50" below zero */
export const formatUsd = (cents: number): string =>
    `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`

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
    return precise ? tokens.toLocaleString('en-US') : String(tokens)
}

/** a whole number with commas, the same in every browser language (X2): "1,234,567" */
export const formatCount = (count: number): string => count.toLocaleString('en-US')

/** the day of a date, the same in every browser language (X2): "Dec 6" */
export const formatDay = (date: Date): string =>
    date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** the time of the clock, with no zero in front (T17): "9:05 AM" */
export const formatClock = (date: Date): string =>
    date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

/** a day with its time (T17): "Dec 6, 9:05 AM". '' when the text is not a date */
export const formatDateTime = (iso: string | number | Date): string => {
    const date = iso instanceof Date ? iso : new Date(iso)
    if (Number.isNaN(date.getTime())) return ''
    return `${formatDay(date)}, ${formatClock(date)}`
}

/**
 * A length of time (T18): "40s", "2m 14s", "1h 05m". The smaller part of two has two
 * digits. From an hour up the seconds are not shown.
 */
export const formatSpan = (ms: number): string => {
    const seconds = Math.max(0, Math.floor(ms / 1000))
    if (seconds < 60) return `${seconds}s`
    const minutes = Math.floor(seconds / 60)
    if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
    return formatMinutes(minutes)
}

/** a length of time in whole minutes (T18): "38m", "2h 05m" */
export const formatMinutes = (minutes: number): string => {
    const whole = Math.max(0, Math.floor(minutes))
    if (whole < 60) return `${whole}m`
    return `${Math.floor(whole / 60)}h ${String(whole % 60).padStart(2, '0')}m`
}

/** a size of text or of a file (T19): "512 B", "1.2 KB", "3.4 MB" */
export const formatSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`
    // one decimal, and none for a whole number: "1.2 KB", "2 KB"
    const amount = (value: number) => value.toFixed(1).replace(/\.0$/, '')
    if (bytes < 1024 * 1024) return `${amount(bytes / 1024)} KB`
    return `${amount(bytes / (1024 * 1024))} MB`
}
