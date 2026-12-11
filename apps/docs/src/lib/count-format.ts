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
