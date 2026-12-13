import React from 'react'

import { useAppStore } from '@/app/store'

/**
 * Tells the inbox toast how tall the card in the bottom right is, so the toast sits above it
 * (X1-A). offsetHeight is in CSS px, so page zoom does not change it.
 */
export const useCornerCardHeight = (ref: React.RefObject<HTMLElement | null>, active: boolean) => {
    const setCornerCardHeight = useAppStore((s) => s.setCornerCardHeight)

    React.useEffect(() => {
        const el = ref.current
        if (!active || !el) return
        const measure = () => setCornerCardHeight(el.offsetHeight)
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        return () => {
            observer.disconnect()
            setCornerCardHeight(0)
        }
    }, [ref, active, setCornerCardHeight])
}
