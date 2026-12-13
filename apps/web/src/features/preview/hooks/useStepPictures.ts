import React from 'react'

import { workspaceAPI, type BrowserStep } from '@/features/preview/api/workspace'

// the pictures of steps never change: read each one once per page
const pictures = new Map<string, string | null>()
const reading = new Map<string, Promise<string | null>>()

const keyOf = (sessionId: string, stepId: string) => `${sessionId}:${stepId}`

/** one step's picture (a data URL), read once and kept; null when it has none */
export const readStepPicture = (sessionId: string, stepId: string): Promise<string | null> => {
    const key = keyOf(sessionId, stepId)
    if (pictures.has(key)) return Promise.resolve(pictures.get(key) ?? null)
    const running = reading.get(key)
    if (running) return running
    const next = workspaceAPI
        .getBrowserStepScreenshot(sessionId, stepId)
        .then((src) => {
            const picture = src || null
            pictures.set(key, picture)
            return picture
        })
        .catch((error: unknown) => {
            console.warn('[computer] could not read the step picture', error)
            return null
        })
        .finally(() => {
            reading.delete(key)
        })
    reading.set(key, next)
    return next
}

/** DT5-A: the pictures of the strip's steps, by step id */
export const useStepPictures = (sessionId: string | null | undefined, steps: BrowserStep[]) => {
    const [shown, setShown] = React.useState<Record<string, string | null>>({})
    const ids = steps
        .filter((step) => step.hasPicture !== false)
        .map((step) => step.id)
        .join(',')

    React.useEffect(() => {
        if (!sessionId || !ids) return
        let isCurrent = true
        for (const stepId of ids.split(',')) {
            void readStepPicture(sessionId, stepId).then((src) => {
                if (!isCurrent) return
                setShown((prev) => (prev[stepId] === src ? prev : { ...prev, [stepId]: src }))
            })
        }
        return () => {
            isCurrent = false
        }
    }, [sessionId, ids])

    return shown
}
