import React from 'react'

/** the small spinner of a button at work ("Creating…", "Saving…"): before its text (review C10) */
export const ButtonSpinner: React.FC = () => (
    <span
        aria-hidden="true"
        className="mr-1.5 inline-block h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent align-[-1px] motion-reduce:animate-none"
    />
)
