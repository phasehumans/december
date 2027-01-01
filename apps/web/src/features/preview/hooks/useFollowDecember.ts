import React from 'react'

import type { EditStep } from '@/features/preview/lib/editorChanges'

import { useAppStore } from '@/app/store'
import { editStepsOf, workingStepOf } from '@/features/preview/lib/editorChanges'

/**
 * F-A: while December works, the Editor opens the file it writes. Each run starts with it
 * on; a click or a scroll in the Editor stops it, and "Follow" starts it again.
 */
export const useFollowDecember = (data: {
    isVisible: boolean
    /** the user types something: the file under it stays */
    isHeld: boolean
    /** the files that are there: a path that still streams in is not one of them */
    files: string[] | undefined
    onFollow: (step: EditStep) => void
}) => {
    const { isVisible, isHeld, files, onFollow } = data
    const isGenerating = useAppStore((state) => state.isGenerating)
    const working = useAppStore((state) =>
        state.isGenerating ? workingStepOf(editStepsOf(state.messages), state.messages) : null
    )
    const listed = React.useMemo(() => new Set(files), [files])
    // a file that is written for the first time is there once its step ended
    const step =
        working && (working.status === 'success' || listed.has(working.path)) ? working : null

    const [isFollowing, setIsFollowing] = React.useState(true)
    // known at once: a file the user opens in the same moment must not be replaced
    const isStoppedRef = React.useRef(false)
    const setFollowing = React.useCallback((on: boolean) => {
        isStoppedRef.current = !on
        setIsFollowing(on)
    }, [])
    React.useEffect(() => {
        if (isGenerating) setFollowing(true)
    }, [isGenerating, setFollowing])

    const onFollowRef = React.useRef(onFollow)
    onFollowRef.current = onFollow
    const stepRef = React.useRef(step)
    stepRef.current = step
    const key = step ? `${step.id}:${step.path}:${step.status}` : null
    React.useEffect(() => {
        if (!key || !isFollowing || isStoppedRef.current) return
        if (!isVisible || isHeld || !stepRef.current) return
        onFollowRef.current(stepRef.current)
    }, [key, isFollowing, isVisible, isHeld])

    const stop = React.useCallback(() => setFollowing(false), [setFollowing])
    const toggle = React.useCallback(() => setFollowing(isStoppedRef.current), [setFollowing])
    return { step, isGenerating, isFollowing, stop, toggle }
}
