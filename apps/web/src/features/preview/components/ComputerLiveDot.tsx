import React from 'react'

/** DT2-B: the green dot on the Computer tab while the agent uses the screen */
export const ComputerLiveDot: React.FC = () => (
    <span
        data-testid="computer-live-dot"
        aria-label="In use"
        className="pointer-events-none h-[6px] w-[6px] shrink-0 rounded-full bg-[#4ADE80]"
    />
)
