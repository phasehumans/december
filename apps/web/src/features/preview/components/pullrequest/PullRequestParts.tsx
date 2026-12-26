import { Check, X } from 'lucide-react'
import React from 'react'

import type { PrActor, PrState } from '@/features/pullrequests/types'

import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { primaryButtonClass as sharedPrimaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { cn } from '@/shared/lib/utils'

/** small parts the views of the pull request tab share: buttons, avatar, state word, marks */

/** the outline button of the workspace (listActionButtonClass), off when disabled */
export const buttonClass = cn(
    listActionButtonClass,
    'whitespace-nowrap disabled:opacity-50 disabled:cursor-default disabled:hover:bg-transparent'
)

/** the smaller outline button in rows and threads */
export const smallButtonClass = cn(buttonClass, 'px-2.5 py-[3px] text-[12px]')

/** the white button of the one main action */
export const primaryButtonClass = cn(sharedPrimaryButtonClass, 'whitespace-nowrap')

export const smallPrimaryButtonClass = cn(primaryButtonClass, 'px-2.5 py-[3px] text-[12px]')

/** a card of the conversation: one border, radius 10 */
export const cardClass = 'rounded-[10px] border border-[#262626] bg-[var(--ws-bg,#191919)]'

export const textAreaClass =
    'w-full resize-y rounded-[8px] border border-[#333] bg-[var(--ws-bg,#191919)] px-2.5 py-2 text-[13px] text-[#EDEDEF] placeholder:text-[#7B7A79] outline-none focus:border-[#5A5A5A] font-sans'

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

/** the one radio mark of the pull request tab (review R11): the merge methods and the review type */
export const RadioMark: React.FC<{ checked: boolean }> = ({ checked }) => (
    <span
        aria-hidden="true"
        className={cn(
            'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
            checked ? 'border-[#EDEDED]' : 'border-[#4A4948]'
        )}
    >
        {checked && <span className="h-2 w-2 rounded-full bg-[#EDEDED]" />}
    </span>
)

/** how long "Sent to chat" stays on a Fix with December button: 2 s, as every "Sent" (T20) */
const SENT_MS = 2000

/** review R4: what a send to the chat says when it fails */
export const SEND_TO_CHAT_ERROR = 'Could not send to the chat. Try again.'

/**
 * "Fix with December" (C9-A): sends the built text to this session's chat, the same path as
 * typing it, and says "Sent to chat" for a moment. Hidden when the tab has no chat to send to.
 * Review R4: off while it sends, so two fast clicks send one message; a send that throws
 * shows a red line before the button.
 */
export const FixButton: React.FC<{
    onSendToChat?: (text: string) => Promise<boolean>
    buildText: () => string
    className?: string
}> = ({ onSendToChat, buildText, className }) => {
    const [sent, setSent] = React.useState(false)
    const [isSending, setIsSending] = React.useState(false)
    const [hasFailed, setHasFailed] = React.useState(false)
    // a ref, not the state: two clicks in the same moment see the same state
    const sendingRef = React.useRef(false)
    const mountedRef = React.useRef(true)
    const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    React.useEffect(() => {
        mountedRef.current = true
        return () => {
            mountedRef.current = false
            if (timer.current) clearTimeout(timer.current)
        }
    }, [])
    if (!onSendToChat) return null
    const send = async () => {
        if (sendingRef.current) return
        sendingRef.current = true
        setIsSending(true)
        setHasFailed(false)
        let went = false
        let failed = false
        try {
            // "Sent to chat" only when it went: out of credits sends nothing
            went = await onSendToChat(buildText())
        } catch (error) {
            console.warn('[FixButton] could not send to the chat', error)
            failed = true
        }
        sendingRef.current = false
        if (!mountedRef.current) return
        setIsSending(false)
        setHasFailed(failed)
        if (!went) return
        setSent(true)
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => setSent(false), SENT_MS)
    }
    return (
        <>
            {hasFailed && (
                <span
                    role="alert"
                    className={cn('min-w-0 truncate text-[12px] text-[#F87171]', className)}
                >
                    {SEND_TO_CHAT_ERROR}
                </span>
            )}
            <button
                type="button"
                disabled={sent || isSending}
                onClick={() => void send()}
                className={cn(smallButtonClass, !hasFailed && className)}
            >
                {sent ? 'Sent to chat' : 'Fix with December'}
            </button>
        </>
    )
}

/** review R3: Ctrl or Cmd with Enter sends a comment that goes to the host at once */
export const isSendKey = (event: React.KeyboardEvent): boolean =>
    event.key === 'Enter' &&
    (event.ctrlKey || event.metaKey) &&
    !event.shiftKey &&
    !event.nativeEvent.isComposing

/** the error of a refused write, as the server words it */
export const WriteError: React.FC<{ message: string | null }> = ({ message }) =>
    message ? (
        <span role="alert" className="text-[12px] text-[#F87171]">
            {message}
        </span>
    ) : null
