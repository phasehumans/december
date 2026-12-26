import { Check, Copy } from 'lucide-react'
import React from 'react'

import { formatClock, formatListDate } from '@/shared/lib/format'
import { cn } from '@/shared/lib/utils'

/** how long the copy mark stays a check (MO4) */
const COPIED_MS = 1500

/** "2:02 PM": the time of a message in the user's own time zone, or '' when there is none */
export const clockTime = (iso?: string | null): string => {
    if (!iso) return ''
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return ''
    return formatClock(date)
}

/** the day and the time, for the tooltip of a clock time: "Dec 6, 2:02 PM" (T17) */
export const fullTime = (iso?: string | null): string | undefined => {
    if (!iso) return undefined
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return undefined
    return `${formatListDate(iso)}, ${formatClock(date)}`
}

/**
 * The small copy button of the chat (HV1-B, HV2-B, CP4-B). MO4: the copy mark turns into a
 * white check for 1.2 s; there is no toast.
 */
export const CopyButton: React.FC<{
    /** the text to copy, read at the click */
    getText: () => string
    label?: string
    className?: string
}> = ({ getText, label = 'Copy', className }) => {
    const [copied, setCopied] = React.useState(false)
    const timerRef = React.useRef<number | null>(null)
    React.useEffect(
        () => () => {
            if (timerRef.current !== null) window.clearTimeout(timerRef.current)
        },
        []
    )
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(getText())
        } catch (error) {
            // the browser refused (no permission, not a secure page): the mark stays as it is
            console.warn('[chat] could not copy', error)
            return
        }
        setCopied(true)
        if (timerRef.current !== null) window.clearTimeout(timerRef.current)
        timerRef.current = window.setTimeout(() => setCopied(false), COPIED_MS)
    }
    return (
        <button
            type="button"
            onClick={() => void copy()}
            aria-label={copied ? 'Copied' : label}
            data-copied={copied ? 'true' : undefined}
            className={cn(
                'grid h-6 w-6 shrink-0 place-items-center rounded-[6px] cursor-pointer transition-colors hover:bg-[#222222] active:bg-[#222222]',
                copied ? 'text-white' : 'text-[#8E8D8C] hover:text-[#EDEDEF]',
                className
            )}
        >
            {copied ? (
                <Check
                    size={14}
                    strokeWidth={1.8}
                    aria-hidden="true"
                    className="animate-chat-row-in"
                />
            ) : (
                <Copy size={14} strokeWidth={1.6} aria-hidden="true" />
            )}
        </button>
    )
}

/**
 * The quiet row of a message's actions: shown while the mouse is on the message (its
 * `group/msg`), or while a key has the focus in it. `always`: shown on a phone too, where
 * there is no hover (the last reply only). `hanging`: the row hangs in the gap under the
 * message, over the top of the next row, so while it is hidden it takes no clicks and the
 * mouse over the next row does not show it.
 */
export const actionsRowClass = (always: boolean, hanging = false) =>
    cn(
        'flex h-6 items-center gap-1 text-[12px] text-[#7B7A79] opacity-0 transition-opacity duration-100 group-hover/msg:opacity-100 focus-within:opacity-100 motion-reduce:transition-none',
        always ? '[@media(hover:none)]:opacity-100' : '[@media(hover:none)]:hidden',
        hanging &&
            'pointer-events-none group-hover/msg:pointer-events-auto focus-within:pointer-events-auto'
    )
