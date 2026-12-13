import React from 'react'

import {
    OFFICE_H,
    OFFICE_W,
    drawOffice,
    type OfficeLabel,
    type Role,
} from '../../office/officeEngine'
import { STILL_FRAME_MS } from '../OfficeCanvas'

import { cn } from '@/shared/lib/utils'

const SPRITE_W = 20
const SPRITE_H = 22

// one still office, drawn once, that every sprite is cut from
let still: { canvas: HTMLCanvasElement; labels: Map<Role, OfficeLabel> } | null = null
const getStill = () => {
    if (still) return still
    const canvas = document.createElement('canvas')
    canvas.width = OFFICE_W
    canvas.height = OFFICE_H
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.imageSmoothingEnabled = false
    const labels = drawOffice(ctx, STILL_FRAME_MS)
    still = { canvas, labels: new Map(labels.map((l) => [l.role, l])) }
    return still
}

/** a crew member's head and shoulders, cut from the pixel office, for rows and headers */
export const CrewSprite: React.FC<{ role: Role; className?: string }> = ({ role, className }) => {
    const ref = React.useRef<HTMLCanvasElement | null>(null)

    React.useEffect(() => {
        const ctx = ref.current?.getContext('2d')
        const source = getStill()
        const label = source?.labels.get(role)
        if (!ctx || !source || !label) return
        ctx.imageSmoothingEnabled = false
        ctx.clearRect(0, 0, SPRITE_W, SPRITE_H)
        // the tag sits above the head, or under the feet when it is below
        const top = label.below ? label.y - SPRITE_H : label.y
        ctx.drawImage(
            source.canvas,
            Math.round(label.x - SPRITE_W / 2),
            Math.round(top),
            SPRITE_W,
            SPRITE_H,
            0,
            0,
            SPRITE_W,
            SPRITE_H
        )
    }, [role])

    return (
        <canvas
            ref={ref}
            width={SPRITE_W}
            height={SPRITE_H}
            aria-hidden="true"
            className={cn('shrink-0 rounded-[4px] bg-[#232323]', className)}
            style={{ imageRendering: 'pixelated' }}
        />
    )
}
