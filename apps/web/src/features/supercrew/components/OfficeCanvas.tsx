import React from 'react'

import { tourOffset } from '../lib/camera'
import { onCrewArt, type CrewRole } from '../office/crewArt'
import {
    DESKS_X,
    LABEL_TEXT,
    OFFICE_FINE,
    OFFICE_H,
    OFFICE_W,
    drawOffice,
    type LabelRole,
    type OfficeLabel,
} from '../office/officeEngine'

import { cn } from '@/shared/lib/utils'

const LABEL_ROLES = Object.keys(LABEL_TEXT) as LabelRole[]
const isCrew = (role: LabelRole): role is CrewRole => role !== 'dog' && role !== 'you'

// the planner is at the reviewer's desk, and everybody has their eyes open
const STILL_FRAME_MS = 11400

// the camera moves every frame, the people about 30 times a second
const DRAW_EVERY_MS = 32

const DOT: Partial<Record<LabelRole, string>> = {
    plan: 'bg-[#F0B85C]',
    dog: 'bg-[#8F8E8D]',
    you: 'bg-[#8F8E8D]',
}

// the desk rows, in office pixels: from the name tags above the back desks to the front desks' legs.
// a short, wide frame shows only these, so no wall band above them and no rug below
const DESKS_TOP = 29
const DESKS_BOTTOM = 158

const clamp = (value: number, low: number, high: number) =>
    low > high ? (low + high) / 2 : Math.min(high, Math.max(low, value))

// the live Super Crew office, with a camera. the office is one canvas; the camera only moves
// and scales it, and places the name tags on top. it runs while it is on screen; with reduced motion
// it shows one still frame. it always fills its frame.
// scale: screen pixels for one office pixel, for small frames. without it the whole office fits.
// still: one frame and no animation, for the dim office behind the pictures.
// tour: a slow look around the rooms, for tall frames. follow: the camera goes to this person.
// desks: frame the desk rows only (the phone sheet's short picture).
// onPick: a click on a person in the picture.
export const OfficeCanvas: React.FC<{
    className?: string
    style?: React.CSSProperties
    scale?: number
    still?: boolean
    tour?: boolean
    desks?: boolean
    follow?: CrewRole | null
    onPick?: (role: CrewRole) => void
}> = ({
    className,
    style,
    scale,
    still = false,
    tour = false,
    desks = false,
    follow = null,
    onPick,
}) => {
    const frameRef = React.useRef<HTMLDivElement | null>(null)
    const canvasRef = React.useRef<HTMLCanvasElement | null>(null)
    const tagRefs = React.useRef<Partial<Record<LabelRole, HTMLSpanElement | null>>>({})
    const labelsRef = React.useRef<OfficeLabel[]>([])
    const cameraRef = React.useRef<{ x: number; y: number; scale: number } | null>(null)
    // the running scene reads the person from here, so a pick does not start it again
    const followRef = React.useRef(follow)
    const redrawRef = React.useRef<(() => void) | null>(null)

    React.useEffect(() => {
        followRef.current = follow
        redrawRef.current?.()
    }, [follow])

    React.useEffect(() => {
        const box = frameRef.current
        const canvas = canvasRef.current
        const ctx = canvas?.getContext('2d')
        if (!box || !canvas || !ctx) return
        const moving = !still && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        let width = 0
        let height = 0
        let last = 0
        let tourStart = 0
        let drawn = -Infinity

        const render = (t: number) => {
            if (!width || !height) return
            if (Math.abs(t - drawn) >= DRAW_EVERY_MS) {
                drawn = t
                labelsRef.current = drawOffice(ctx, t)
            }
            const labels = labelsRef.current

            const base =
                scale ??
                Math.max(width / OFFICE_W, height / (desks ? DESKS_BOTTOM - DESKS_TOP : OFFICE_H))
            const person = labels.find((l) => l.role === followRef.current)
            const target = {
                x: DESKS_X,
                y: desks ? (DESKS_TOP + DESKS_BOTTOM) / 2 : OFFICE_H / 2,
                scale: base,
            }
            if (person) {
                target.x = person.x
                target.y = person.y + 18
                target.scale = base * (width < 560 ? 1.35 : 1.7)
                tourStart = t
            } else if (tour && moving) {
                tourStart ||= t
                target.x += tourOffset((t - tourStart) / 1000)
            }
            const from = cameraRef.current
            const k = moving && from ? 1 - Math.exp(-Math.min(100, t - last) / 220) : 1
            last = t
            const camera = from ?? target
            const next = {
                x: camera.x + (target.x - camera.x) * k,
                y: camera.y + (target.y - camera.y) * k,
                scale: camera.scale + (target.scale - camera.scale) * k,
            }
            const halfW = width / next.scale / 2
            const halfH = height / next.scale / 2
            next.x = clamp(next.x, halfW, OFFICE_W - halfW)
            next.y = clamp(next.y, halfH, OFFICE_H - halfH)
            cameraRef.current = next

            const left = width / 2 - next.x * next.scale
            const top = height / 2 - next.y * next.scale
            canvas.style.transform = `translate(${left}px, ${top}px) scale(${next.scale / OFFICE_FINE})`
            // smaller than one screen pixel, hard pixels would flicker
            const fine = (next.scale / OFFICE_FINE) * (window.devicePixelRatio || 1)
            canvas.style.imageRendering = fine < 1 ? 'auto' : 'pixelated'
            for (const role of LABEL_ROLES) {
                const el = tagRefs.current[role]
                if (!el) continue
                const label = labels.find((l) => l.role === role)
                const x = label ? left + label.x * next.scale : -1
                const y = label ? top + label.y * next.scale : -1
                const inside = x > 14 && x < width - 14 && y > 12 && y < height
                el.style.visibility = inside ? 'visible' : 'hidden'
                el.style.transform = `translate(${x}px, ${y - 1}px) translate(-50%, -100%)`
            }
        }

        const measure = () => {
            width = box.clientWidth
            height = box.clientHeight
            cameraRef.current = null
            render(moving && last ? last : STILL_FRAME_MS)
        }
        measure()
        // the people come in when their picture is loaded
        const stopArt = onCrewArt(() => {
            drawn = -Infinity
            if (!moving) render(STILL_FRAME_MS)
        })
        redrawRef.current = moving ? null : () => render(STILL_FRAME_MS)
        const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
        sizes?.observe(box)

        let frame = 0
        let visible = true
        const loop = (t: number) => {
            if (visible) render(t)
            frame = requestAnimationFrame(loop)
        }
        if (moving) frame = requestAnimationFrame(loop)
        const views =
            moving && typeof IntersectionObserver !== 'undefined'
                ? new IntersectionObserver((entries) => {
                      visible = entries.some((e) => e.isIntersecting)
                  })
                : null
        views?.observe(box)

        return () => {
            stopArt()
            cancelAnimationFrame(frame)
            sizes?.disconnect()
            views?.disconnect()
            redrawRef.current = null
        }
    }, [still, scale, tour, desks])

    const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
        const camera = cameraRef.current
        if (!onPick || !camera) return
        const rect = e.currentTarget.getBoundingClientRect()
        // the page can be zoomed on wide screens, so the click is measured against the drawn size
        const zoom = rect.width / e.currentTarget.clientWidth
        const x = camera.x + ((e.clientX - rect.left - rect.width / 2) / zoom) * (1 / camera.scale)
        const y = camera.y + ((e.clientY - rect.top - rect.height / 2) / zoom) * (1 / camera.scale)
        let near: CrewRole | null = null
        let best = 20
        for (const label of labelsRef.current) {
            const distance = Math.hypot(label.x - x, label.y + 10 - y)
            if (!isCrew(label.role) || distance >= best) continue
            best = distance
            near = label.role
        }
        if (near) onPick(near)
    }

    return (
        <div
            ref={frameRef}
            onClick={onPick ? onClick : undefined}
            className={cn('relative overflow-hidden', className)}
            style={style}
        >
            <canvas
                ref={canvasRef}
                width={OFFICE_W * OFFICE_FINE}
                height={OFFICE_H * OFFICE_FINE}
                aria-hidden="true"
                className="absolute left-0 top-0 max-w-none origin-top-left"
            />
            {!still &&
                LABEL_ROLES.map((role) => (
                    <span
                        key={role}
                        ref={(el) => {
                            tagRefs.current[role] = el
                        }}
                        className={cn(
                            'pointer-events-none invisible absolute left-0 top-0 flex items-center whitespace-nowrap rounded-full bg-[#171717]/90 font-medium text-[#EDEDEF]',
                            scale
                                ? 'gap-[3px] px-1 text-[8px] leading-[12px]'
                                : 'gap-1 px-[7px] text-[10.5px] leading-[16px]'
                        )}
                    >
                        <span
                            className={cn(
                                'rounded-full',
                                scale ? 'h-1 w-1' : 'h-[5px] w-[5px]',
                                DOT[role] ?? 'bg-[#4ADE80]'
                            )}
                        />
                        {LABEL_TEXT[role]}
                    </span>
                ))}
        </div>
    )
}
