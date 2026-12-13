import React from 'react'

/**
 * A still thin grey line where the first line will come, while a shell connects
 * or starts, or a running process has printed nothing yet. It does not blink: only a
 * focused shell's own cursor does. It stands on the first
 * cell of the screen (14px in, 8px down, like the xterm host).
 */
export const WaitingCursor: React.FC<{ fontSize: number }> = ({ fontSize }) => (
    <span
        aria-hidden="true"
        data-testid="terminal-waiting-cursor"
        style={{ fontSize }}
        className="pointer-events-none absolute left-3.5 top-2 w-px h-[1.4em] bg-[#5E5D5C]"
    />
)
