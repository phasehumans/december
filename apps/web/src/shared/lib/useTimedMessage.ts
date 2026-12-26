import React from 'react'

/** how long the line of a failed action stays on the screen (review M6: 5 seconds everywhere) */
export const ACTION_ERROR_MS = 5000

/**
 * A message that goes by itself: `[message, setMessage]`, like useState. A message that is
 * set leaves after `ms`; null clears it at once. The setter keeps its identity.
 */
export const useTimedMessage = (
    ms: number = ACTION_ERROR_MS
): [string | null, (message: string | null) => void] => {
    const [message, setMessage] = React.useState<string | null>(null)
    const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)

    const show = React.useCallback(
        (next: string | null) => {
            if (timer.current) clearTimeout(timer.current)
            timer.current = null
            setMessage(next)
            if (next) timer.current = setTimeout(() => setMessage(null), ms)
        },
        [ms]
    )

    React.useEffect(
        () => () => {
            if (timer.current) clearTimeout(timer.current)
        },
        []
    )

    return [message, show]
}
