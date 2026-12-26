import React from 'react'

/**
 * U2: after a check that failed, the cursor goes back to a field when it is in none (a
 * press on the button leaves it on the button, which is off while the check runs).
 */
export const useFocusAfterError = (
    isPending: boolean,
    hasError: boolean,
    focus: () => void
): void => {
    const wasPending = React.useRef(false)
    // the error can come one render after the check ends, so the end of a check is kept
    const checkEnded = React.useRef(false)
    const focusRef = React.useRef(focus)
    focusRef.current = focus
    React.useEffect(() => {
        if (isPending) {
            wasPending.current = true
            checkEnded.current = false
            return
        }
        if (wasPending.current) {
            wasPending.current = false
            checkEnded.current = true
        }
        if (!checkEnded.current || !hasError) return
        checkEnded.current = false
        const active = document.activeElement
        if (active instanceof HTMLInputElement && !active.disabled) return
        focusRef.current()
    }, [isPending, hasError])
}
