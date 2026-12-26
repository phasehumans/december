import React from 'react'

import { CREW, LIVE_NOTES, LIVE_NOTE_MS, ROLE_OF } from '../../lib/intro'

import { CrewFace, CrewHead } from './CrewFace'

import type { CrewRole } from '../../office/crewArt'

import { cn } from '@/shared/lib/utils'

/**
 * the crew's heads beside the Super Crew heading (E1). a click sends the camera to that person, a
 * second click sends it back; the name and the task are in the card. as tall as
 * the heading's text, so all seven fit next to it on a 360 px phone too
 */
export const CrewHeads: React.FC<{
    follow: CrewRole | null
    onPick: (role: CrewRole) => void
}> = ({ follow, onPick }) => (
    <div className="flex shrink-0">
        {CREW.map(({ name }) => {
            const on = follow === ROLE_OF[name]
            return (
                <button
                    key={name}
                    type="button"
                    aria-label={name}
                    aria-pressed={on}
                    onClick={() => onPick(ROLE_OF[name])}
                    className={cn(
                        'flex h-8 w-7 shrink-0 items-center justify-center rounded-[8px] transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#87b2f4]',
                        on ? 'bg-[#2A2A2A]' : 'hover:bg-[#232323] active:bg-[#232323]'
                    )}
                >
                    {/* a head fills the lower part of its picture, so it is moved up to the middle */}
                    <CrewHead role={ROLE_OF[name]} className="h-6 w-6 -translate-y-[2px]" />
                </button>
            )
        })}
    </div>
)

/** who the camera is on: what they do, where they sit and what they are on */
export const CrewCard: React.FC<{ role: CrewRole }> = ({ role }) => {
    const person = CREW.find(({ name }) => ROLE_OF[name] === role)
    if (!person) return null
    return (
        <div className="pointer-events-none absolute bottom-3 left-3 z-[2] flex items-end gap-3 overflow-hidden rounded-[12px] border border-[#2A2928] bg-[#1E1E1E] pl-2.5 pr-4 pt-2 animate-chat-rise motion-reduce:animate-none">
            <CrewFace role={role} hands={false} />
            <div className="pb-2 text-[12.5px] leading-[19px] text-[#A1A09F]">
                <div className="text-[14px] font-semibold text-[#EDEDED]">{person.name}</div>
                <div>{person.does}</div>
                <div>
                    {person.where} · {person.now}
                </div>
            </div>
        </div>
    )
}

/**
 * the live note at the top left of the office (E5): a new one every few seconds. phones: the face
 * and the words only. with reduced motion the first note stays
 */
export const LiveNote: React.FC<{ isPhone: boolean }> = ({ isPhone }) => {
    const [index, setIndex] = React.useState(0)
    React.useEffect(() => {
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
        const timer = window.setInterval(
            () => setIndex((now) => (now + 1) % LIVE_NOTES.length),
            LIVE_NOTE_MS
        )
        return () => window.clearInterval(timer)
    }, [])
    const { name, text, added, removed } = LIVE_NOTES[index]
    return (
        <div
            // keyed, so each note comes in on its own
            key={name}
            className={cn(
                'pointer-events-none absolute z-[2] flex items-center gap-2 whitespace-nowrap rounded-[10px] bg-[#1E1E1E]/95 text-[#A1A09F] animate-chat-rise motion-reduce:animate-none',
                isPhone
                    ? 'left-2 top-2 py-1 pl-1.5 pr-2.5 text-[12px]'
                    : 'left-3 top-2.5 py-1 pl-2 pr-3 text-[12.5px]'
            )}
        >
            <CrewHead role={ROLE_OF[name]} className={isPhone ? 'h-6 w-6' : undefined} />
            <span>
                {!isPhone && <span className="font-medium text-[#EDEDED]">{name} </span>}
                {text}
            </span>
            {added && <span className="-ml-0.5 text-[#4ADE80]">+{added}</span>}
            {removed && <span className="-ml-1 text-[#F87171]">-{removed}</span>}
        </div>
    )
}
