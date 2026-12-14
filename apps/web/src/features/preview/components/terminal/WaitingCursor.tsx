import React from 'react'

/**
 * A still thin grey line where the first line will come, while a shell connects
 * or starts, or a running process has printed nothing yet. Nothing in the Terminal
 * blinks. It stands on the first cell of the screen (14px in, 8px down, like the xterm host), as tall as a letter.
 */
export const WaitingCursor: React.FC<{ fontSize: number }> = ({ fontSize }) => (
    <span
        aria-hidden="true"
        data-testid="terminal-waiting-cursor"
        style={{ fontSize }}
        className="pointer-events-none absolute left-3.5 top-[calc(8px+0.3em)] w-px h-[0.95em] bg-[#5E5D5C]"
    />
)
