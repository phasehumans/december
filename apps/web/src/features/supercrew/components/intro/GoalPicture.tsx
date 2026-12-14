import { Check } from 'lucide-react'
import React from 'react'

import { GOALS, ROLE_OF } from '../../lib/intro'

import { CrewSprite } from './CrewSprite'
import { PictureWindow, Stage, WindowHeader } from './Stage'

import { cn } from '@/shared/lib/utils'

// V2-B: the goals on the left, and who works on the picked one on the right. picking a goal swaps
// only the panel's rows (G3). phones: the goals on top and the panel under them, both as wide as
// the screen, so the panel keeps each member's part.
export const GoalPicture: React.FC<{
    isPhone: boolean
    goalIndex: number
    onPick: (index: number) => void
}> = ({ isPhone, goalIndex, onPick }) => {
    const goal = GOALS[goalIndex] ?? GOALS[0]
    return (
        // phones: tall enough for the biggest crew (4 rows), so a pick never rescales the picture
        <Stage width={isPhone ? 370 : 600} height={isPhone ? 420 : 300}>
            <div
                role="radiogroup"
                aria-label="Goals"
                className={cn(
                    'absolute flex flex-col gap-0.5',
                    isPhone ? 'inset-x-[10px] top-0' : 'left-4 top-11 w-[300px]'
                )}
            >
                {GOALS.map((g, i) => {
                    const on = i === goalIndex
                    return (
                        <button
                            key={g.id}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            onClick={() => onPick(i)}
                            className={cn(
                                'flex items-center gap-2.5 rounded-[8px] px-3 text-left text-[13px] transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#87b2f4]',
                                isPhone ? 'h-11 text-[14px]' : 'h-9',
                                on
                                    ? 'bg-[#252525] text-[#EDEDED]'
                                    : 'text-[#B5B4B3] hover:bg-[#1F1F1F]'
                            )}
                        >
                            {g.label}
                            <Check
                                className={cn(
                                    'ml-auto h-3.5 w-3.5 text-[#D6D5D4] transition-opacity',
                                    on ? 'opacity-100' : 'opacity-0'
                                )}
                                strokeWidth={2.5}
                            />
                        </button>
                    )
                })}
            </div>
            <PictureWindow
                className={isPhone ? 'inset-x-[10px] top-[244px]' : 'left-[330px] top-11 w-[254px]'}
            >
                <WindowHeader>Who works on it</WindowHeader>
                {/* keyed by goal, so the rows come in again for each pick */}
                <div key={goal.id} className="flex flex-col px-3 pb-2 pt-1">
                    {goal.crew.map(([name, part], i) => (
                        <div
                            key={name}
                            className="flex min-w-0 items-center gap-2 whitespace-nowrap py-1.5 text-[12.5px] text-[#D6D5D4] animate-chat-rise motion-reduce:animate-none"
                            style={{ animationDelay: `${i * 70}ms` }}
                        >
                            <CrewSprite role={ROLE_OF[name]} className="h-5 w-[18px]" />
                            {name}
                            <span className="truncate text-[12px] text-[#7B7A79]">{part}</span>
                        </div>
                    ))}
                </div>
            </PictureWindow>
        </Stage>
    )
}
