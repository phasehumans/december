import React from 'react'

const carriesFiles = (event: { dataTransfer?: DataTransfer | null }): boolean =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files')

/**
 * A box that takes dropped files (review C4).
 * - `isFileOver`: a dragged file is over the box, so the box can show it.
 * - A file dropped beside the box does nothing. Without this the browser opens the file in
 *   the tab, in place of the app.
 * Spread `dropProps` on the box, next to its own onDrop and onDragOver.
 */
export const useFileDrop = () => {
    const [isFileOver, setIsFileOver] = React.useState(false)
    // enter and leave also fire for each child of the box: the count says when the file left
    const depthRef = React.useRef(0)

    const reset = React.useCallback(() => {
        depthRef.current = 0
        setIsFileOver(false)
    }, [])

    React.useEffect(() => {
        const onDragOver = (event: DragEvent) => {
            // the box (or another part that takes files) already said yes
            if (event.defaultPrevented || !carriesFiles(event)) return
            event.preventDefault()
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'
        }
        const onDrop = (event: DragEvent) => {
            reset()
            if (!event.defaultPrevented && carriesFiles(event)) event.preventDefault()
        }
        window.addEventListener('dragover', onDragOver)
        window.addEventListener('drop', onDrop)
        window.addEventListener('dragend', reset)
        return () => {
            window.removeEventListener('dragover', onDragOver)
            window.removeEventListener('drop', onDrop)
            window.removeEventListener('dragend', reset)
        }
    }, [reset])

    const dropProps = {
        onDragEnter: (event: React.DragEvent) => {
            if (!carriesFiles(event)) return
            depthRef.current += 1
            setIsFileOver(true)
        },
        onDragLeave: (event: React.DragEvent) => {
            if (!carriesFiles(event)) return
            depthRef.current = Math.max(0, depthRef.current - 1)
            if (depthRef.current === 0) setIsFileOver(false)
        },
    }

    return { isFileOver, dropProps, reset }
}
