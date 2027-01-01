import React from 'react'

// how many rows a list had the last time it loaded, in this browser. the grey rows of the
// settings pages use it, so nothing under a list moves when its data comes (S3). numbers only

const STORAGE_KEY = 'december_row_counts'

const readCounts = (): Record<string, unknown> => {
    try {
        const saved: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}')
        return saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {}
    } catch {
        // Intentionally swallowed: no storage or a broken value means no saved counts
        return {}
    }
}

/** the count of the last load. `count` is undefined while the list loads or when it failed */
export const useRememberedCount = (
    name: string,
    count: number | undefined,
    fallback: number
): number => {
    const [expected] = React.useState(() => {
        const saved = readCounts()[name]
        return typeof saved === 'number' ? saved : fallback
    })
    React.useEffect(() => {
        if (count === undefined) return
        try {
            window.localStorage.setItem(
                STORAGE_KEY,
                JSON.stringify({ ...readCounts(), [name]: count })
            )
        } catch {
            // Intentionally swallowed: with no storage the grey rows use the usual number
        }
    }, [name, count])
    return expected
}

/** another user signs in here: their lists have other counts */
export const clearRememberedCounts = (): void => {
    try {
        window.localStorage.removeItem(STORAGE_KEY)
    } catch {
        // Intentionally swallowed: with no storage there is nothing to clear
    }
}
