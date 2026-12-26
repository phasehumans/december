import React from 'react'

/** a sheet let go lower than this closes. the same line as the shared BottomSheet */
export const SHEET_CLOSE_DRAG_PX = 90

/**
 * K2: drag down on the handle to close, for a phone sheet that is not the shared BottomSheet
 * (the search sheet has its own height and keyboard rules). It behaves as BottomSheet does:
 * the sheet follows the finger, a release lower than 90 px closes it, a shorter drag lets
 * it go back up.
 *
 * Put `handleProps` on the handle, and `dragY` on the sheet as translateY. While
 * `isDragging` the sheet must have no transition, so it stays under the finger.
 */
export const useSheetDrag = (data: { isOpen: boolean; onClose: () => void }) => {
    const { isOpen, onClose } = data
    const [dragY, setDragY] = React.useState(0)
    const [isDragging, setIsDragging] = React.useState(false)
    const startRef = React.useRef<number | null>(null)
    const dragRef = React.useRef(0)
    const onCloseRef = React.useRef(onClose)
    React.useEffect(() => {
        onCloseRef.current = onClose
    }, [onClose])

    // a closed sheet opens at its own place the next time
    React.useEffect(() => {
        if (isOpen) return
        startRef.current = null
        dragRef.current = 0
        setDragY(0)
        setIsDragging(false)
    }, [isOpen])

    const handleProps = React.useMemo(() => {
        const end = () => {
            if (startRef.current === null) return
            startRef.current = null
            setIsDragging(false)
            if (dragRef.current > SHEET_CLOSE_DRAG_PX) {
                // the sheet stays where the finger left it and slides down from there
                onCloseRef.current()
                return
            }
            dragRef.current = 0
            setDragY(0)
        }
        return {
            onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
                startRef.current = event.clientY
                dragRef.current = 0
                setIsDragging(true)
                event.currentTarget.setPointerCapture?.(event.pointerId)
            },
            onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
                if (startRef.current === null) return
                dragRef.current = Math.max(0, event.clientY - startRef.current)
                setDragY(dragRef.current)
            },
            onPointerUp: end,
            onPointerCancel: end,
        }
    }, [])

    return { dragY, isDragging, handleProps }
}
