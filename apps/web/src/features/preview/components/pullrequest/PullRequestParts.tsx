import { Check, X } from 'lucide-react'
import React from 'react'

import type { PrActor, PrState } from '@/features/pullrequests/types'

import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { cn } from '@/shared/lib/utils'

/** small parts the views of the pull request tab share: buttons, avatar, state word, marks */

/** the outline button of the workspace (listActionButtonClass), off when disabled */
export const buttonClass = cn(
    listActionButtonClass,
    'whitespace-nowrap disabled:opacity-45 disabled:cursor-default disabled:hover:bg-transparent'
)

/** the smaller outline button in rows and threads */
export const smallButtonClass = cn(buttonClass, 'px-2.5 py-[3px] text-[12px]')

/** the white button of the one main action */
export const primaryButtonClass =
    'rounded-lg border border-[#EDEDEF] bg-[#EDEDEF] px-3 py-1 text-[12.5px] font-medium text-[#111] whitespace-nowrap transition-colors hover:bg-white cursor-pointer disabled:opacity-45 disabled:cursor-default disabled:hover:bg-[#EDEDEF]'

export const smallPrimaryButtonClass = cn(primaryButtonClass, 'px-2.5 py-[3px] text-[12px]')

/** a card of the conversation: one border, radius 10 */
export const cardClass = 'rounded-[10px] border border-[#262626] bg-[var(--ws-bg,#191919)]'

export const textAreaClass =
    'w-full resize-y rounded-[8px] border border-[#333] bg-[var(--ws-bg,#191919)] px-2.5 py-2 text-[13px] text-[#EDEDEF] placeholder:text-[#6B7280] outline-none focus:border-[#4A4A4A] font-sans'

/** a plain 20 px circle; the December app gets the ✱ mark on white. no initials */
export const Avatar: React.FC<{ actor: PrActor | null | undefined; size?: number }> = ({
    actor,
    size = 20,
}) => (
    <span
        aria-hidden="true"
        data-testid={actor?.isDecember ? 'avatar-december' : 'avatar'}
        style={{ width: size, height: size }}
        className={cn(
            'shrink-0 rounded-full grid place-items-center text-[12px] leading-none select-none',
            actor?.isDecember ? 'bg-[#EDEDEF] text-[#111] font-bold' : 'bg-[#2E2E2E]'
        )}
    >
        {actor?.isDecember ? '✱' : null}
    </span>
)

const STATE_WORDS: Record<PrState, { label: string; className: string }> = {
    open: { label: 'Open', className: 'text-[#4ADE80]' },
    merged: { label: 'Merged', className: 'text-[#C084FC]' },
    closed: { label: 'Closed', className: 'text-[#F87171]' },
    draft: { label: 'Draft', className: 'text-[#8E8D8C]' },
}

/** the state as a coloured word, not a pill (C3-A) */
export const StateWord: React.FC<{ state: PrState }> = ({ state }) => (
    <span className={cn('font-medium', STATE_WORDS[state].className)}>
        {STATE_WORDS[state].label}
    </span>
)

/** a state from the store or the server; one that is not known reads as open */
export const toPrState = (value: unknown): PrState => {
    const state = typeof value === 'string' ? value.toLowerCase() : ''
    return state === 'merged' || state === 'closed' || state === 'draft' ? state : 'open'
}

export const BranchChip: React.FC<{ name: string }> = ({ name }) => (
    <span className="max-w-[260px] truncate rounded-[5px] bg-[#232323] px-1.5 py-[1px] font-mono text-[12px] text-[#D6D5D4]">
        {name}
    </span>
)

export const OkMark: React.FC<{ className?: string }> = ({ className }) => (
    <Check aria-hidden="true" className={cn('h-3.5 w-3.5 shrink-0 text-[#4ADE80]', className)} />
)

export const FailMark: React.FC<{ className?: string }> = ({ className }) => (
    <X aria-hidden="true" className={cn('h-3.5 w-3.5 shrink-0 text-[#F87171]', className)} />
)

/** a running check: an amber dot */
export const RunningMark: React.FC<{ className?: string }> = ({ className }) => (
    <span
        aria-hidden="true"
        className={cn('grid h-3.5 w-3.5 shrink-0 place-items-center', className)}
    >
        <span className="h-2 w-2 rounded-full bg-[#E8C08A]" />
    </span>
)

/** a grey dot: waiting, skipped, nothing to say */
export const MutedMark: React.FC<{ className?: string }> = ({ className }) => (
    <span
        aria-hidden="true"
        className={cn('grid h-3.5 w-3.5 shrink-0 place-items-center', className)}
    >
        <span className="h-2 w-2 rounded-full bg-[#555]" />
    </span>
)

/** how long "Sent to chat" stays on a Fix with December button */
const SENT_MS = 2500

/**
 * "Fix with December" (C9-A): sends the built text to this session's chat, the same path as
 * typing it, and says "Sent to chat" for a moment. Hidden when the tab has no chat to send to.
 */
export const FixButton: React.FC<{
    onSendToChat?: (text: string) => Promise<boolean>
    buildText: () => string
    className?: string
}> = ({ onSendToChat, buildText, className }) => {
    const [sent, setSent] = React.useState(false)
    const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    React.useEffect(
        () => () => {
            if (timer.current) clearTimeout(timer.current)
        },
        []
    )
    if (!onSendToChat) return null
    const send = async () => {
        // "Sent to chat" only when it went: out of credits sends nothing
        if (!(await onSendToChat(buildText()))) return
        setSent(true)
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => setSent(false), SENT_MS)
    }
    return (
        <button
            type="button"
            disabled={sent}
            onClick={() => void send()}
            className={cn(smallButtonClass, className)}
        >
            {sent ? 'Sent to chat' : 'Fix with December'}
        </button>
    )
}

/** the error of a refused write, as the server words it */
export const WriteError: React.FC<{ message: string | null }> = ({ message }) =>
    message ? (
        <span role="alert" className="text-[12px] text-rose-300">
            {message}
        </span>
    ) : null
