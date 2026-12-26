// Short forms of a count for the landing page. They have no data of their own,
// so a test can use them with no request to the npm registry.

/** A short number for a card: 17489 gives "17k+", 1723 gives "1.7k+", 211 gives "211" */
export const formatCount = (count: number): string => {
    if (count >= 1_000_000) return `${Math.floor(count / 100_000) / 10}M+`
    if (count >= 10_000) return `${Math.floor(count / 1000)}k+`
    if (count >= 1000) return `${Math.floor(count / 100) / 10}k+`
    return String(count)
}

/** A number rounded down for a sentence ("more than 1,700 times"): 1723 gives "1,700" */
export const roundDownForText = (count: number): string => {
    const step = count >= 10_000 ? 1000 : count >= 1000 ? 100 : count >= 100 ? 10 : 1
    return (Math.floor(count / step) * step).toLocaleString('en-US')
}

/**
 * The text of a card number that counts up to `to`, at `progress` (0 at the start, 1 at the end).
 * It slows down near the end (ease-out cubic). A number of 1000 or more keeps the "k+" form all
 * the way ("0.0k+" up to "2.4k+"), so the text does not change its form while it counts.
 * It is never more than the end text, and progress 1 gives formatCount(to).
 */
export const countUpText = (to: number, progress: number): string => {
    if (progress >= 1) return formatCount(to)
    const eased = 1 - Math.pow(1 - Math.max(0, progress), 3)
    const value = to * eased
    if (to < 1000) return String(Math.round(value))
    if (value >= 1_000_000) return `${Math.floor(value / 100_000) / 10}M+`
    if (value >= 10_000) return `${Math.floor(value / 1000)}k+`
    return `${(Math.floor(value / 100) / 10).toFixed(1)}k+`
}
