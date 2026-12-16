import React from 'react'

import computerWordmark from '../../../../../assets/computer-wordmark.png'

import type { ScreenStartStep } from '@/features/preview/lib/computerScreen'

import { createSea, SEA_DOT, seaRowsAt, type Sea } from '@/features/preview/lib/computerSea'
import { cn } from '@/shared/lib/utils'

interface Size {
    width: number
    height: number
}

/** the sea is drawn this often: enough for slow waves, light on the laptop */
const FRAME_MS = 1000 / 15
/** HO-B: the waves come to rest on the wallpaper, then the live desktop fades in */
export const START_SETTLE_MS = 400
export const START_FADE_MS = 450
/** past this a slow start shows its seconds, so it does not look stuck */
const START_SECONDS_AFTER_MS = 20_000

/** how far the sea may rise: up to the next real step, never past it */
const levelFor = (step: ScreenStartStep | null) => {
    if (step === 'ready') return 1
    if (step === 'desktop') return 0.86
    return step === 'screen' ? 0.57 : 0.36
}

const startWords = (step: ScreenStartStep | null) => {
    if (step === 'ready') return 'Connecting'
    return step ? 'Opening the desktop' : 'Starting the computer'
}

const prefersStill = () =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** AN-C: the wallpaper's sea, rising with the real start steps and drifting slowly */
const ComputerSea: React.FC<{
    step: ScreenStartStep | null
    screenSize: Size
    isSettling: boolean
    isPixelated: boolean
}> = ({ step, screenSize, isSettling, isPixelated }) => {
    const canvasRef = React.useRef<HTMLCanvasElement | null>(null)
    const { width, height } = screenSize
    const sea = React.useMemo<Sea>(() => createSea({ width, height }), [width, height])
    // where the sea is now; a new step or size goes on from here
    const motionRef = React.useRef({ level: 0, drift: 1, time: 0 })
    const goalRef = React.useRef({ level: levelFor(step), isSettling })
    React.useEffect(() => {
        goalRef.current = { level: levelFor(step), isSettling }
    }, [step, isSettling])

    React.useEffect(() => {
        const canvas = canvasRef.current
        const context = canvas?.getContext?.('2d')
        if (!canvas || !context) return
        const image = context.createImageData(sea.width, sea.height)
        const pixels = new Uint32Array(image.data.buffer)
        const isStill = prefersStill()
        let request = 0
        let last = 0
        const draw = (now: number) => {
            request = requestAnimationFrame(draw)
            // the tab is mounted twice, one copy hidden by CSS: that one draws nothing
            if (now - last < FRAME_MS || canvas.clientWidth === 0) return
            const passed = last ? Math.min(0.2, (now - last) / 1000) : 0
            last = now
            const motion = motionRef.current
            const goal = goalRef.current
            motion.time += passed
            if (goal.isSettling) {
                // at rest a few frames early, so the fade begins on the still wallpaper
                const part = (passed * 1000) / (START_SETTLE_MS * 0.6)
                motion.level = Math.min(1, motion.level + part)
                motion.drift = Math.max(0, motion.drift - part)
            } else {
                motion.level += (goal.level - motion.level) * Math.min(1, passed * 1.4)
            }
            sea.draw(pixels, {
                rows: seaRowsAt(motion.level),
                drift: isStill ? 0 : motion.drift * motion.drift * (3 - 2 * motion.drift),
                time: motion.time,
            })
            context.putImageData(image, 0, 0)
        }
        request = requestAnimationFrame(draw)
        return () => cancelAnimationFrame(request)
    }, [sea])

    return (
        <canvas
            ref={canvasRef}
            data-testid="computer-sea"
            aria-hidden
            width={sea.width}
            height={sea.height}
            className="absolute left-0 top-0"
            // the last dots of a row may pass the screen's edge, as on the desktop
            style={{
                width: `${((sea.width * SEA_DOT) / width) * 100}%`,
                height: `${((sea.height * SEA_DOT) / height) * 100}%`,
                imageRendering: isPixelated ? 'pixelated' : 'auto',
            }}
        />
    )
}

/** the wordmark's own width and its place on the desktop (WORDMARK_TOP in december-desktop) */
const WORDMARK_WIDTH = 1024
const WORDMARK_TOP = '26%'

/**
 * RC1-A + AN-C + WD-B: the start screen while the desktop starts for the first time (no picture
 * yet). It is the desktop's own wallpaper, at the desktop's own size: the sea rises with the
 * real steps, with one line of words under the wordmark. `isLeaving`: the live desktop is
 * there behind it, so the sea comes to rest and fades out, then `onLeft` runs
 */
export const ComputerStartScreen: React.FC<{
    step: ScreenStartStep | null
    /** the size it shows at, in CSS pixels */
    size: Size
    /** the computer screen's own size: the sea has the waves of its wallpaper */
    screenSize: Size
    isLeaving?: boolean
    onLeft?: () => void
    /** the small window has no room for words */
    hasWords?: boolean
    testId?: string
    children?: React.ReactNode
}> = ({
    step,
    size,
    screenSize,
    isLeaving = false,
    onLeft,
    hasWords = true,
    testId = 'computer-start-screen',
    children,
}) => {
    const [seconds, setSeconds] = React.useState(0)
    React.useEffect(() => {
        const startedAt = Date.now()
        const timer = setInterval(() => {
            const passed = Date.now() - startedAt
            if (passed >= START_SECONDS_AFTER_MS) setSeconds(Math.floor(passed / 1000))
        }, 1000)
        return () => clearInterval(timer)
    }, [])

    const onLeftRef = React.useRef(onLeft)
    React.useEffect(() => {
        onLeftRef.current = onLeft
    }, [onLeft])
    React.useEffect(() => {
        if (!isLeaving) return
        const timer = setTimeout(() => onLeftRef.current?.(), START_SETTLE_MS + START_FADE_MS)
        return () => clearTimeout(timer)
    }, [isLeaving])

    const words = startWords(isLeaving ? 'ready' : step)
    return (
        <div
            data-testid={testId}
            data-leaving={isLeaving || undefined}
            className={cn(
                'absolute inset-0 z-[12] overflow-hidden font-sans select-none transition-opacity ease-out',
                isLeaving && 'pointer-events-none opacity-0'
            )}
            style={{
                transitionDuration: `${START_FADE_MS}ms`,
                transitionDelay: isLeaving ? `${START_SETTLE_MS}ms` : '0ms',
            }}
        >
            <div className="computer-fade-in absolute inset-0 overflow-hidden bg-white">
                <ComputerSea
                    step={step}
                    screenSize={screenSize}
                    isSettling={isLeaving}
                    isPixelated={size.width >= screenSize.width}
                />
                <div
                    className="absolute inset-x-0 flex flex-col items-center"
                    style={{ top: WORDMARK_TOP }}
                >
                    <img
                        src={computerWordmark}
                        alt=""
                        draggable={false}
                        style={{ width: `${(WORDMARK_WIDTH / screenSize.width) * 100}%` }}
                    />
                    {hasWords && (
                        <div
                            className={cn(
                                'mt-2 flex flex-col items-center gap-2 px-4 text-center transition-opacity duration-200',
                                isLeaving && 'opacity-0'
                            )}
                        >
                            <span
                                role="status"
                                className="text-[13px] font-medium text-[#64748B] whitespace-nowrap"
                            >
                                {words}
                                {seconds > 0 && ` · ${seconds} s`}
                            </span>
                            {!isLeaving && children}
                        </div>
                    )}
                </div>
            </div>
        </div>
    )
}

/**
 * Keeps the start screen up from the first step until the live desktop is really there: while
 * the stream connects (`isConnecting`), and while it settles and fades (`isLeaving`)
 */
export const useFirstStart = ({
    isStarting,
    isConnecting,
    isConnected,
}: {
    isStarting: boolean
    isConnecting: boolean
    isConnected: boolean
}) => {
    const [isOn, setIsOn] = React.useState(false)
    React.useEffect(() => {
        if (isStarting) setIsOn(true)
        else if (!isConnecting && !isConnected) setIsOn(false)
    }, [isStarting, isConnecting, isConnected])
    const end = React.useCallback(() => setIsOn(false), [])
    return { isConnecting: isOn && isConnecting, isLeaving: isOn && isConnected, end }
}
