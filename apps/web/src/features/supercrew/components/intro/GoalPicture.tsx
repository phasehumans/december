import { Check } from 'lucide-react'
import React from 'react'

import { GOALS, ROLE_OF } from '../../lib/intro'

import { CrewTable } from './CrewTable'
import { DESKTOP_STAGE, PictureWindow, Stage, WindowHeader } from './Stage'

import { cn } from '@/shared/lib/utils'

// V2-B: the goals on the left, and who works on the picked one on the right, at
// one table. picking a goal swaps
// only the table's people and rows (G3). phones: the goals on top and the panel under them, both as wide as
// the screen, so the panel keeps each member's part.
export const GoalPicture: React.FC<{
    isPhone: boolean
    goalIndex: number
    onPick: (index: number) => void
}> = ({ isPhone, goalIndex, onPick }) => {
    const goal = GOALS[goalIndex] ?? GOALS[0]
    return (
        // phones: tall enough for the biggest crew (4 rows), so a pick never rescales the picture
        <Stage {...(isPhone ? { width: 370, height: 510 } : DESKTOP_STAGE)}>
            <PictureWindow
                role="radiogroup"
                aria-label="Goals"
                className={cn(
                    'flex flex-col gap-0.5 p-1.5',
                    isPhone ? 'inset-x-[10px] top-0' : 'left-5 top-[62px] w-[316px]'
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
                                'flex items-center gap-2.5 rounded-[8px] px-3.5 text-left text-[14px] transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#87b2f4]',
                                isPhone ? 'h-[42px]' : 'h-11',
                                on
                                    ? 'bg-[#252525] text-[#EDEDED]'
                                    : 'text-[#B5B4B3] hover:bg-[#1F1F1F] active:bg-[#1F1F1F]'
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
            </PictureWindow>
            <CrewTable
                key={goal.id}
                roles={goal.crew.map(([name]) => ROLE_OF[name])}
                style={
                    isPhone
                        ? { left: 12, width: 346, top: 302 }
                        : { left: 352, width: 348, top: 98 }
                }
            >
                <WindowHeader>Who works on it</WindowHeader>
                {/* the table is keyed by goal, so its people and rows come in again for each pick */}
                <div className="flex flex-col px-3 py-1">
                    {goal.crew.map(([name, part], i) => (
                        <div
                            key={name}
                            className={cn(
                                'flex min-w-0 items-center whitespace-nowrap text-[13px] text-[#D6D5D4] animate-chat-rise motion-reduce:animate-none',
                                isPhone ? 'h-[33px]' : 'h-[38px]'
                            )}
                            style={{ animationDelay: `${i * 70}ms` }}
                        >
                            <span className="w-[84px] shrink-0">{name}</span>
                            <span className="truncate text-[#8E8D8C]">{part}</span>
                        </div>
                    ))}
                </div>
            </CrewTable>
        </Stage>
    )
}
