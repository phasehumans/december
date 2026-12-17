import React from 'react'

import { cn } from '@/shared/lib/utils'

/** the desktop pictures' size at full width: the office at two screen pixels a pixel */
export const DESKTOP_STAGE = { width: 720, height: 380 }

/**
 * a picture laid out at a fixed size, scaled down to fit its frame and centred, so its windows keep
 * their places at every width (the phone pictures have their own, narrower layouts)
 */
export const Stage: React.FC<{ width: number; height: number; children: React.ReactNode }> = ({
    width,
    height,
    children,
}) => {
    const ref = React.useRef<HTMLDivElement | null>(null)
    const [scale, setScale] = React.useState(1)

    React.useLayoutEffect(() => {
        const el = ref.current
        if (!el) return
        const fit = () => {
            const w = el.clientWidth
            const h = el.clientHeight
            if (!w || !h) return
            setScale(Math.min(1, w / width, h / height))
        }
        fit()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(fit)
        observer.observe(el)
        return () => observer.disconnect()
    }, [width, height])

    return (
        <div ref={ref} className="absolute inset-0 overflow-hidden">
            <div
                className="absolute left-1/2 top-1/2"
                style={{ width, height, transform: `translate(-50%, -50%) scale(${scale})` }}
            >
                {children}
            </div>
        </div>
    )
}

/** a window inside a picture: the same box as December's popovers */
export const PictureWindow: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
    className,
    ...rest
}) => (
    <div
        className={cn(
            'absolute overflow-hidden rounded-[10px] border border-[#2A2A2A] bg-[#171717] shadow-[0_12px_32px_rgba(0,0,0,0.45)]',
            className
        )}
        {...rest}
    />
)

export const WindowHeader: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="flex h-8 items-center gap-[7px] whitespace-nowrap border-b border-[#232323] px-2.5 text-[12px] font-medium text-[#D6D5D4]">
        {children}
    </div>
)
