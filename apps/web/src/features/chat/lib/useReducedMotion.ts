import React from 'react'

const QUERY = '(prefers-reduced-motion: reduce)'

/** true when the system asks for less motion: live marks stand still */
export const useReducedMotion = (): boolean => {
    const [reduced, setReduced] = React.useState(
        () => typeof window !== 'undefined' && Boolean(window.matchMedia?.(QUERY).matches)
    )
    React.useEffect(() => {
        const media = window.matchMedia?.(QUERY)
        if (!media) return
        const onChange = () => setReduced(media.matches)
        media.addEventListener?.('change', onChange)
        return () => media.removeEventListener?.('change', onChange)
    }, [])
    return reduced
}
