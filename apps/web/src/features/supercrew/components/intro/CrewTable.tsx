import React from 'react'

import { CREW_ROLES, type CrewRole } from '../../office/crewArt'

import { CrewFace } from './CrewFace'

import { cn } from '@/shared/lib/utils'

const WOOD = 'rounded-[2px] bg-[linear-gradient(#a8906f_0_2px,#8d7758_2px_6px,#5f4c39_6px)]'

const ALIGN = { left: 'justify-start pl-5', center: 'justify-around', right: 'justify-end pr-5' }

/**
 * people behind a table, and what they work on as the front of that table (W1, C1). style.top is the
 * top of the box; the faces and the wooden edge take the 70 px above it
 */
export const CrewTable: React.FC<{
    roles: CrewRole[]
    align?: keyof typeof ALIGN
    /** the box under the edge */
    className?: string
    style: React.CSSProperties
    children: React.ReactNode
}> = ({ roles, align = 'center', className, style, children }) => (
    <div className="absolute" style={style}>
        <div className={cn('absolute -inset-x-0.5 -top-2.5 h-2.5', WOOD)} />
        {/* in front of the edge, so the hands lie on it */}
        <div className={cn('absolute inset-x-0 -top-[70px] flex', ALIGN[align])}>
            {roles.map((role) => (
                <CrewFace key={role} role={role} />
            ))}
        </div>
        <div
            className={cn(
                'overflow-hidden rounded-b-[10px] border border-t-0 border-[#2A2A2A] bg-[#171717] shadow-[0_12px_32px_rgba(0,0,0,0.45)]',
                className
            )}
        >
            {children}
        </div>
    </div>
)

/**
 * the whole crew at one long table, for the card under the prompt box. small: for phones, so all
 * seven fit at 360 px. clicks go through to the card
 */
export const CrewBench: React.FC<{ small?: boolean; greet?: boolean; className?: string }> = ({
    small = false,
    greet = false,
    className,
}) => (
    <div
        className={cn('pointer-events-none relative', small ? 'h-[53px]' : 'h-[70px]', className)}
        aria-hidden="true"
    >
        <div className={cn('absolute inset-x-0 bottom-0', small ? 'h-2' : 'h-2.5', WOOD)} />
        {/* faces that do not fit wrap to a second line, which is cut off: never half a face.
            only the bottom is cut, so a name can stand above a head */}
        <div
            className={cn(
                'relative flex flex-wrap justify-center [clip-path:inset(-24px_0_0_0)]',
                small ? 'h-[51px] px-[7px]' : 'h-[68px] px-2.5'
            )}
        >
            {CREW_ROLES.map((role) => (
                <CrewFace
                    key={role}
                    role={role}
                    greet={greet}
                    className={small ? '-mx-[7px] h-[51px] w-[51px]' : '-mx-2.5'}
                />
            ))}
        </div>
    </div>
)
