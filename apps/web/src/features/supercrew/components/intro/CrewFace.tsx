import React from 'react'

import { mouseFrom, onFaceTick } from '../../lib/faceClock'
import { faceTile } from '../../lib/faceMotion'
import { CREW, ROLE_OF } from '../../lib/intro'
import {
    CREW_ROLES,
    FACE_SIZE,
    HEAD_SIZE,
    drawFace,
    drawHead,
    onCrewArt,
    type CrewRole,
    type FaceTile,
} from '../../office/crewArt'

import { cn } from '@/shared/lib/utils'

/** a crew member's head, for rows */
export const CrewHead: React.FC<{ role: CrewRole; className?: string }> = ({ role, className }) => {
    const ref = React.useRef<HTMLCanvasElement | null>(null)
    React.useEffect(() => {
        const ctx = ref.current?.getContext('2d')
        if (!ctx) return
        return onCrewArt(() => drawHead(ctx, role))
    }, [role])
    return (
        <canvas
            ref={ref}
            width={HEAD_SIZE}
            height={HEAD_SIZE}
            aria-hidden="true"
            className={cn('h-8 w-8 shrink-0', className)}
        />
    )
}

/**
 * a crew member's face and shoulders, 68 px. they breathe, look around, follow the mouse with their
 * eyes, and wave with their name when the mouse is on them. hands: they rest on the table in front;
 * without hands the person only blinks. with reduced motion it is one still picture
 */
/** how long a greeting wave lasts, and how far apart two people start theirs */
const GREET_MS = 1300
const GREET_STEP_MS = 110

export const CrewFace: React.FC<{
    role: CrewRole
    hands?: boolean
    /** wave once when it comes on screen, without the name (the joined screen, L1-A) */
    greet?: boolean
    className?: string
}> = ({ role, hands = true, greet = false, className }) => {
    const ref = React.useRef<HTMLCanvasElement | null>(null)
    const [waving, setWaving] = React.useState(false)
    React.useEffect(() => {
        const canvas = ref.current
        const ctx = canvas?.getContext('2d')
        if (!canvas || !ctx) return
        let shown: FaceTile | null = null
        const show = (tile: FaceTile) => {
            if (tile === shown) return
            shown = tile
            drawFace(ctx, role, tile)
        }
        let stopTick: (() => void) | null = null
        let greetFrom: number | null = null
        const stopArt = onCrewArt(() => {
            show(hands ? 'rest' : 'no-hands')
            if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
            stopTick = onFaceTick((now) => {
                // not everybody at the same moment
                const seconds = now / 1000 + CREW_ROLES.indexOf(role) * 0.77
                if (!hands) {
                    const blink = faceTile(seconds, false, { x: 0, y: 0 }) === 'blink'
                    show(blink ? 'no-hands-blink' : 'no-hands')
                    return
                }
                greetFrom ??= now + CREW_ROLES.indexOf(role) * GREET_STEP_MS
                const greeting = greet && now >= greetFrom && now < greetFrom + GREET_MS
                const mouse = mouseFrom(canvas, now)
                const hover = mouse?.hover ?? false
                setWaving(hover)
                show(faceTile(seconds, hover || greeting, mouse?.fresh ? mouse.look : null))
            })
        })
        return () => {
            stopArt()
            stopTick?.()
        }
    }, [role, hands, greet])
    return (
        <span
            aria-hidden="true"
            className={cn(
                'relative block h-[68px] w-[68px] shrink-0',
                waving && 'z-[1]',
                className
            )}
        >
            <canvas
                ref={ref}
                width={FACE_SIZE}
                height={FACE_SIZE}
                className="block h-full w-full"
                style={{ imageRendering: 'pixelated' }}
            />
            {waving && (
                <span className="pointer-events-none absolute -top-3 left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-[#171717] px-[7px] text-[10.5px] font-medium leading-[16px] text-[#EDEDEF]">
                    <span className="h-[5px] w-[5px] rounded-full bg-[#4ADE80]" />
                    {CREW.find(({ name }) => ROLE_OF[name] === role)?.name}
                </span>
            )}
        </span>
    )
}
