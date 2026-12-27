import React from 'react'

import { version as cliVersion } from '../../../../../../package.json'
import frame from '../../../../../docs/src/lib/terminal-frame.json'

// The terminal of the landing page (apps/docs TerminalWindowMock.astro), for the CLI card on the
// onboarding start step. Both draw the same real TUI frame: packages/tui/scripts/landing-terminal-frame.ts
// makes it. The window is laid out at real size on a 680 x 425 stage, then scaled to the panel.

type Part = [text: string, color: string | null, background: string | null, bold: 1 | null]

const ROWS = frame as unknown as Part[][]

// the frame has the version it was painted with: show the version of this release
const partText = (text: string): string =>
    /^ v\d+\.\d+\.\d+$/.test(text) ? ` v${cliVersion}` : text

export const OnboardingTerminalMock: React.FC = () => (
    <div
        className="absolute inset-0 overflow-hidden"
        role="img"
        aria-label="December running in a terminal"
    >
        <div
            className="absolute left-0 top-0 w-[680px] h-[425px] origin-top-left select-none"
            style={{ transform: 'scale(tan(atan2(100cqw, 680px)))' }}
        >
            <div className="absolute left-[66px] top-[54px] h-[470px] flex flex-col overflow-hidden rounded-[12px] border border-[#3a3a3a] bg-[#18181b] shadow-[0_20px_60px_rgba(15,23,42,0.25)]">
                <div className="relative flex items-center h-[34px] shrink-0 bg-[#111113] border-b border-[#27272a] px-[14px]">
                    <span className="relative z-10 flex gap-[8px]">
                        <span className="w-[12px] h-[12px] rounded-full bg-[#ff5f57]" />
                        <span className="w-[12px] h-[12px] rounded-full bg-[#febc2e]" />
                        <span className="w-[12px] h-[12px] rounded-full bg-[#28c840]" />
                    </span>
                    <span className="absolute inset-x-0 text-center font-sans text-[12.5px] text-[#a1a1aa]">
                        december · Add rate limiting to login
                    </span>
                </div>
                <div className="px-[12px] py-[8px] font-mono text-[13px] leading-[17px] text-[#E4E4E7]">
                    {ROWS.map((row, y) => (
                        <p key={y} className="w-[100ch] h-[17px] whitespace-pre overflow-hidden">
                            {row.map(([text, color, background, bold], i) => (
                                <span
                                    key={i}
                                    style={{
                                        color: color ?? undefined,
                                        background: background ?? undefined,
                                        fontWeight: bold ? 700 : undefined,
                                    }}
                                >
                                    {partText(text)}
                                </span>
                            ))}
                        </p>
                    ))}
                </div>
            </div>
        </div>
    </div>
)
