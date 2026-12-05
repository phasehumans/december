import React from 'react'

import { cn } from '@/shared/lib/utils'

/**
 * "Copy" under a reply or a message of the user, shown on hover (always on touch screens).
 * Says "Copied" for 2s.
 */
export const CopyButton: React.FC<{ text: string; className?: string }> = ({ text, className }) => {
    const [copied, setCopied] = React.useState(false)

    React.useEffect(() => {
        if (!copied) return
        const timer = setTimeout(() => setCopied(false), 2000)
        return () => clearTimeout(timer)
    }, [copied])

    const copy = () => {
        void navigator.clipboard
            ?.writeText(text)
            .then(() => setCopied(true))
            .catch((error: unknown) => {
                console.warn('[chat] could not copy the text', error)
            })
    }

    return (
        <button
            type="button"
            onClick={copy}
            className={cn(
                'rounded-[6px] px-1.5 py-0.5 text-[11.5px] text-[#5E5D5C] transition-opacity duration-150 hover:text-[#C4C3C2] cursor-pointer',
                'opacity-0 group-hover/copy:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
                copied && 'opacity-100',
                className
            )}
        >
            {copied ? 'Copied' : 'Copy'}
        </button>
    )
}
