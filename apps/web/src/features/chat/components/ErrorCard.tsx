import React from 'react'
import { useInRouterContext, useNavigate } from 'react-router-dom'

import { Collapse, TrailingChevron } from './StepRows'

import { useAppStore } from '@/app/store'
import {
    describeRunError,
    type RunErrorAction,
    type RunErrorFacts,
} from '@/features/chat/lib/runError'
import { useModelSelection } from '@/features/home/model-selection'

const PRIMARY =
    'shrink-0 rounded-[8px] border border-[#EDEDED] bg-[#EDEDED] px-2.5 py-1 text-[12px] font-medium text-[#141414] hover:bg-white cursor-pointer transition-colors disabled:cursor-default disabled:opacity-70'
const SECONDARY =
    'shrink-0 rounded-[8px] border border-[#333333] bg-[#1E1E1E] px-2.5 py-1 text-[12px] font-medium text-[#EDEDEF] hover:bg-[#252525] cursor-pointer transition-colors disabled:cursor-default disabled:opacity-70'

const LABELS: Record<RunErrorAction, string> = {
    retry: 'Retry',
    add_credits: 'Add credits',
    switch_to_credits: 'Switch to December credits',
    api_keys: 'API keys',
    new_session: 'New session',
    reload: 'Reload',
}

const PATHS: Partial<Record<RunErrorAction, string>> = {
    api_keys: '/settings/models',
    new_session: '/',
}

/** a button that opens a page of the app; a turn drawn outside the router opens it by URL */
const RouterLinkButton: React.FC<{ to: string; className: string; children: React.ReactNode }> = ({
    to,
    className,
    children,
}) => {
    const navigate = useNavigate()
    return (
        <button type="button" onClick={() => navigate(to)} className={className}>
            {children}
        </button>
    )
}

const LinkButton: React.FC<{ to: string; className: string; children: React.ReactNode }> = (
    props
) => {
    const inRouter = useInRouterContext()
    if (inRouter) return <RouterLinkButton {...props} />
    return (
        <button
            type="button"
            onClick={() => window.location.assign(props.to)}
            className={props.className}
        >
            {props.children}
        </button>
    )
}

const Spinner: React.FC = () => (
    <span
        aria-hidden="true"
        className="mr-1.5 inline-block h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-[#8E8D8C] border-t-transparent align-[-1px] motion-reduce:animate-none"
    />
)

interface ErrorCardProps {
    /** the text the worker or the provider sent */
    error: string
    facts: RunErrorFacts
    /** sends the last message again; only the last turn has it, and not while December works */
    onRetry?: () => void
}

/**
 * A failed turn: a short title, one grey line and the buttons that fix it, in the box of the
 * turn overview. The raw text opens under Details. Retry shows "Retrying…", and the card
 * folds away once the new run starts.
 */
export const ErrorCard: React.FC<ErrorCardProps> = ({ error, facts, onRetry }) => {
    const copy = React.useMemo(() => describeRunError(error, facts), [error, facts])
    const [switched, setSwitched] = React.useState(false)
    const [details, setDetails] = React.useState(false)
    const [retrying, setRetrying] = React.useState(false)
    const [gone, setGone] = React.useState(false)

    // the new run started: this turn is no longer the last one, so Retry leaves it
    React.useEffect(() => {
        if (!retrying) return
        if (!onRetry) {
            setGone(true)
            return
        }
        // the box refused the message (a spend limit, a sign in): the button comes back
        const timer = setTimeout(() => setRetrying(false), 5000)
        return () => clearTimeout(timer)
    }, [retrying, onRetry])

    const retry = () => {
        if (!onRetry || retrying) return
        setRetrying(true)
        onRetry()
    }

    const switchToCredits = () => {
        // credits on the last Claude model used on credits; nothing is sent again by itself
        useModelSelection.getState().select({ model: '', provider: '', source: 'CREDITS' })
        setSwitched(true)
    }

    const actions = (switched ? (['retry'] as RunErrorAction[]) : copy.actions).filter(
        (action) => action !== 'retry' || Boolean(onRetry)
    )

    const button = (action: RunErrorAction, index: number) => {
        const className = index === 0 ? PRIMARY : SECONDARY
        const path = PATHS[action]
        if (path) {
            return (
                <LinkButton key={action} to={path} className={className}>
                    {LABELS[action]}
                </LinkButton>
            )
        }
        const onClick =
            action === 'retry'
                ? retry
                : action === 'add_credits'
                  ? () => useAppStore.getState().setShowOutOfCreditsModal(true)
                  : action === 'switch_to_credits'
                    ? switchToCredits
                    : () => window.location.reload()
        return (
            <button
                key={action}
                type="button"
                onClick={onClick}
                disabled={action === 'retry' && retrying}
                className={className}
            >
                {action === 'retry' && retrying ? (
                    <>
                        <Spinner />
                        Retrying…
                    </>
                ) : (
                    LABELS[action]
                )}
            </button>
        )
    }

    const raw = copy.raw && copy.raw !== copy.title ? copy.raw : undefined
    const hasRow = actions.length > 0 || switched || Boolean(raw)

    return (
        <Collapse open={!gone}>
            <div
                data-error-card
                className="flex flex-col gap-[3px] rounded-[10px] border border-[#2A2928] bg-[#181818] px-3 py-2.5 font-sans"
            >
                <div className="text-[13.5px] font-medium leading-[1.5] text-[#EDEDED] break-words">
                    {copy.title}
                </div>
                {copy.detail && (
                    <div className="text-[13px] leading-[1.55] text-[#8E8D8C] break-words">
                        {copy.detail}
                    </div>
                )}
                {hasRow && (
                    <div className="mt-[7px] flex flex-wrap items-center gap-2">
                        {actions.map(button)}
                        {switched && (
                            <span className="text-[12.5px] text-[#8E8D8C]">
                                ✓ Switched to December credits
                            </span>
                        )}
                        {raw && (
                            <button
                                type="button"
                                onClick={() => setDetails((value) => !value)}
                                aria-expanded={details}
                                className="ml-auto flex items-center gap-1.5 text-[12.5px] text-[#7B7A79] hover:text-[#C4C3C2] cursor-pointer"
                            >
                                Details
                                <TrailingChevron open={details} always />
                            </button>
                        )}
                    </div>
                )}
                {raw && (
                    <Collapse open={details}>
                        <pre className="mt-1.5 max-h-56 overflow-auto rounded-[8px] border border-[#222225] bg-[#101010] px-2.5 py-2 font-mono text-[12.5px] leading-[1.55] text-[#A1A09F] whitespace-pre-wrap break-words select-text">
                            {raw}
                        </pre>
                    </Collapse>
                )}
            </div>
        </Collapse>
    )
}
