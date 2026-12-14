import React from 'react'

import { INBOX_ROWS, ROLE_OF, SAMPLE_PR } from '../../lib/intro'

import { CrewSprite } from './CrewSprite'
import { PictureWindow, Stage, WindowHeader } from './Stage'

import { cn } from '@/shared/lib/utils'

// V3-B: the crew's pull request on GitHub (dark theme colours), with December's inbox in front.
// phones: the pull request as wide as the screen and the inbox under it, so nothing is covered.
const prIcon =
    'M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z'
const checkIcon =
    'M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z'

const GhCheck = () => (
    <svg viewBox="0 0 16 16" fill="currentColor" className="h-3.5 w-3.5 shrink-0 text-[#3fb950]">
        <path d={checkIcon} />
    </svg>
)

const branch = 'rounded-[5px] bg-[#388bfd26] px-[5px] font-mono text-[10.5px] text-[#4493f8]'

export const CheckInPicture: React.FC<{ isPhone: boolean }> = ({ isPhone }) => (
    <Stage width={isPhone ? 370 : 600} height={isPhone ? 410 : 300}>
        <div
            className="absolute overflow-hidden rounded-[10px] border border-[#3d444d] bg-[#0d1117] text-[12px] leading-[1.5] text-[#f0f6fc] shadow-[0_12px_32px_rgba(0,0,0,0.45)]"
            style={{
                top: isPhone ? 0 : 16,
                left: isPhone ? 10 : 16,
                width: isPhone ? 350 : 380,
                // phones: the card ends under its button, desktop keeps the inbox's overlap room
                height: isPhone ? 214 : 262,
                fontFamily:
                    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
            }}
        >
            <div className="flex items-center gap-[7px] border-b border-[#3d444d] px-3 py-2.5">
                <span className="inline-flex h-5 items-center gap-1 rounded-full bg-[#238636] px-2 text-[11px] font-medium text-white">
                    <svg viewBox="0 0 16 16" fill="currentColor" className="h-[13px] w-[13px]">
                        <path d={prIcon} />
                    </svg>
                    Open
                </span>
                <span className="font-semibold">{SAMPLE_PR.title}</span>
                <span className="text-[#9198a1]">#{SAMPLE_PR.number}</span>
            </div>
            <div className="px-3 py-2 text-[#9198a1]">
                <span className="font-semibold text-[#f0f6fc]">trydecember</span> bot wants to merge
                3 commits
                <br />
                into <span className={branch}>main</span> from{' '}
                <span className={branch}>{SAMPLE_PR.branch}</span>
            </div>
            <div className="flex items-center gap-2 border-b border-[#3d444db3] px-3 py-2">
                <GhCheck />
                <span>
                    <span className="font-semibold">reviewer</span>{' '}
                    <span className="text-[#9198a1]">(crew) approved these changes</span>
                </span>
            </div>
            <div className="flex items-center gap-2 border-b border-[#3d444db3] px-3 py-2">
                <GhCheck />
                <span>
                    All checks have passed <span className="text-[#9198a1]">· 3 successful</span>
                </span>
            </div>
            <div className="mx-3 my-2.5 flex h-7 items-center justify-center rounded-[6px] bg-[#238636] text-[12px] font-semibold text-white">
                Merge pull request
            </div>
        </div>

        <PictureWindow
            style={isPhone ? { left: 10, right: 10, top: 226 } : { left: 300, top: 96, width: 284 }}
        >
            <WindowHeader>Inbox</WindowHeader>
            <div className="flex flex-col gap-1.5 p-2">
                {INBOX_ROWS.map((row, i) => (
                    <div
                        key={row.name}
                        className={cn(
                            'flex items-start gap-2.5 rounded-[10px] border border-[#242424] bg-[#1C1C1C] px-2.5 py-2',
                            'animate-chat-rise motion-reduce:animate-none'
                        )}
                        style={{ animationDelay: `${200 + i * 280}ms` }}
                    >
                        <CrewSprite role={ROLE_OF[row.name]} className="mt-0.5 h-5 w-[18px]" />
                        <div className="min-w-0 text-[12.5px] leading-[1.45]">
                            <span className="font-medium text-[#D6D5D4]">{row.name}</span>{' '}
                            <span className="text-[#7B7A79]">· {row.kind}</span>
                            <span className="block text-[#919191]">{row.text}</span>
                        </div>
                        <span className="ml-auto shrink-0 text-[11.5px] text-[#5E5D5C]">
                            {row.ago}
                        </span>
                    </div>
                ))}
            </div>
        </PictureWindow>
    </Stage>
)
