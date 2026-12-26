import { PROVIDER_LOGOS } from '@december/shared/provider-logos'
import React from 'react'
import { useInRouterContext, useNavigate } from 'react-router-dom'

import { Collapse, TrailingChevron } from './StepRows'

import type { ReportedError } from '@/features/chat/lib/reportIssue'

import { useAppStore } from '@/app/store'
import { FreeCreditsModal } from '@/features/billing/components/FreeCreditsModal'
import { useFreeCreditRequest, useFreeCreditsAmount } from '@/features/billing/hooks/useBillingData'
import { moveToOwnKey } from '@/features/billing/lib/ownKey'
import {
    describeRunError,
    providerNameOf,
    type RunErrorAction,
    type RunErrorFacts,
} from '@/features/chat/lib/runError'
import { useModelSelection } from '@/features/home/model-selection'
import { profileAPI } from '@/features/profile/api/profile'
import { useByokList } from '@/features/profile/hooks/useByokData'
import { useAddKeyDialog } from '@/features/profile/lib/addKeyDialog'
import { useReportDialog } from '@/features/profile/lib/reportDialog'
import { sessionAPI } from '@/features/sessions/api/session'
import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { cn } from '@/shared/lib/utils'

// the border keeps it as tall as SECONDARY beside it
const PRIMARY = cn(primaryButtonClass, 'btn-press shrink-0 border border-[#EDEDED]')
const SECONDARY =
    'btn-press shrink-0 rounded-[8px] border border-[#333333] bg-[#1E1E1E] px-2.5 py-1 text-[12px] font-medium text-[#EDEDEF] hover:bg-[#252525] cursor-pointer disabled:cursor-default disabled:opacity-50'

const LABELS: Record<RunErrorAction, string> = {
    retry: 'Try again',
    add_credits: 'Add credits',
    switch_to_credits: 'Switch to December credits',
    api_keys: 'API keys',
    add_key: 'Add key',
    replace_key: 'Replace key',
    new_session: 'New session',
    reload: 'Reload',
    start_without_repo: 'Start without repository',
    reconnect_github: 'Reconnect GitHub',
    retry_push: 'Push again',
    own_key: 'Use your own key',
    request_free: 'Request $5 free',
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

/** the end of a free plan (R2-B): its own words and buttons, read from billing */
interface FreePlanEnd {
    detail: string
    canRequestFree: boolean
    freeAmount: string
    onOwnKey: () => void
    onRequestFree: () => void
}

/** the provider's id when it is one that takes a key, else null (the dialog starts at the list) */
const keyProviderOf = (facts: RunErrorFacts): string | null => {
    const id = facts.provider?.trim()
    return id && Object.prototype.hasOwnProperty.call(PROVIDER_LOGOS, id) ? id : null
}

/**
 * A failed turn: a short title, one grey line and the buttons that fix it, in the box of the
 * turn overview. The raw text opens under Details. Try again shows "Trying again…", and the card
 * folds away once the new run starts. Report opens the Report session dialog with this
 * error attached (E-B).
 */
export const ErrorCard: React.FC<ErrorCardProps> = (props) =>
    props.facts?.code === 'FREE_PLAN_USED' ? (
        <FreePlanEndCard {...props} />
    ) : (
        <ErrorCardView {...props} />
    )

/** R2-B: the card after a free plan. Request $5 free shows only while not asked */
const FreePlanEndCard: React.FC<ErrorCardProps> = (props) => {
    const { data: freeRequest, isSuccess: freeRequestLoaded } = useFreeCreditRequest(true)
    const freeAmount = useFreeCreditsAmount()
    const { data: byok } = useByokList(true)
    const [showFreeCredits, setShowFreeCredits] = React.useState(false)
    const canRequestFree = freeRequestLoaded && !freeRequest
    return (
        <>
            <ErrorCardView
                {...props}
                freePlan={{
                    detail: canRequestFree
                        ? `Your free credits are used. Add credits, use your own key, or request ${freeAmount} free.`
                        : 'Your free credits are used. Add credits or use your own key.',
                    canRequestFree,
                    freeAmount,
                    onOwnKey: () => moveToOwnKey(byok?.credentials ?? []),
                    onRequestFree: () => setShowFreeCredits(true),
                }}
            />
            {showFreeCredits && <FreeCreditsModal onClose={() => setShowFreeCredits(false)} />}
        </>
    )
}

const ErrorCardView: React.FC<ErrorCardProps & { freePlan?: FreePlanEnd }> = ({
    error,
    facts,
    onRetry,
    freePlan,
}) => {
    const baseCopy = React.useMemo(() => describeRunError(error, facts), [error, facts])
    const isFreePlanEnd = Boolean(freePlan)
    const copy = React.useMemo(
        () =>
            freePlan
                ? {
                      ...baseCopy,
                      detail: freePlan.detail,
                      actions: baseCopy.actions.filter(
                          (action) => action !== 'request_free' || freePlan.canRequestFree
                      ),
                  }
                : baseCopy,
        [baseCopy, freePlan]
    )
    const sessionId = useAppStore((state) => state.activeProjectId)
    const [switched, setSwitched] = React.useState(false)
    const [details, setDetails] = React.useState(false)
    const [retrying, setRetrying] = React.useState(false)
    const [gone, setGone] = React.useState(false)
    /** a button that waits for the server (Start without repo, Retry push) */
    const [busy, setBusy] = React.useState<RunErrorAction | null>(null)
    /** one grey line after the buttons: the push was asked for, or why the server refused */
    const [note, setNote] = React.useState<string | null>(null)
    const [pushed, setPushed] = React.useState(false)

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

    // Add key and Replace key open the Add key dialog at this provider (K3-B)
    const openKeyDialog = (replacing: boolean) => {
        const provider = keyProviderOf(facts)
        useAddKeyDialog.getState().show(provider ? { provider, replacing } : {})
    }

    const reasonOf = (cause: unknown) =>
        cause instanceof Error && cause.message ? cause.message : 'Something went wrong. Try again.'

    // S3: the session goes on with no repo, then the run starts again as Retry does
    const startWithoutRepo = async () => {
        if (!sessionId || busy) return
        setBusy('start_without_repo')
        setNote(null)
        try {
            await sessionAPI.removeRepo(sessionId)
            setBusy(null)
            retry()
        } catch (cause) {
            setBusy(null)
            setNote(reasonOf(cause))
        }
    }

    // R6: the worker pushes the task branch again; the push result comes as a new event
    const retryPush = async () => {
        if (!sessionId || busy) return
        setBusy('retry_push')
        setNote(null)
        try {
            await sessionAPI.retryPush(sessionId)
            setPushed(true)
            setNote('Pushing again…')
        } catch (cause) {
            setNote(reasonOf(cause))
        } finally {
            setBusy(null)
        }
    }

    const report = () => {
        if (!sessionId) return
        const providerName = providerNameOf(facts)
        const reported: ReportedError = { title: copy.title }
        if (facts.code) reported.code = facts.code
        if (facts.provider) reported.provider = facts.provider
        if (providerName) reported.providerName = providerName
        if (error.trim()) reported.text = error.trim()
        useReportDialog.getState().show({ sessionId, error: reported })
    }

    const onAction = (action: RunErrorAction) => {
        switch (action) {
            case 'retry':
                return retry()
            case 'add_credits':
                return useAppStore.getState().setShowOutOfCreditsModal(true)
            case 'switch_to_credits':
                return switchToCredits()
            case 'add_key':
                return openKeyDialog(false)
            case 'replace_key':
                return openKeyDialog(true)
            case 'start_without_repo':
                return void startWithoutRepo()
            case 'reconnect_github':
                return window.location.assign(profileAPI.getGithubConnectUrl())
            case 'retry_push':
                return void retryPush()
            case 'own_key':
                return freePlan?.onOwnKey()
            case 'request_free':
                return freePlan?.onRequestFree()
            default:
                return window.location.reload()
        }
    }

    const actions = (switched ? (['retry'] as RunErrorAction[]) : copy.actions).filter(
        (action) =>
            (action !== 'retry' || Boolean(onRetry)) &&
            // Start without repo runs again, so it needs Retry too; both need the session
            (action !== 'start_without_repo' || Boolean(onRetry && sessionId)) &&
            (action !== 'retry_push' || (Boolean(sessionId) && !pushed))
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
        return (
            <button
                key={action}
                type="button"
                onClick={() => onAction(action)}
                disabled={(action === 'retry' && retrying) || busy === action}
                className={className}
            >
                {busy === action ? (
                    <>
                        <Spinner />
                        {LABELS[action]}
                    </>
                ) : action === 'retry' && retrying ? (
                    <>
                        <Spinner />
                        Trying again…
                    </>
                ) : action === 'request_free' ? (
                    `Request ${freePlan?.freeAmount ?? '$5'} free`
                ) : (
                    LABELS[action]
                )}
            </button>
        )
    }

    const raw = copy.raw && copy.raw !== copy.title ? copy.raw : undefined
    const hasRow =
        actions.length > 0 || switched || Boolean(note) || Boolean(raw) || Boolean(sessionId)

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
                                Switched to December credits
                            </span>
                        )}
                        {note && <span className="text-[12.5px] text-[#8E8D8C]">{note}</span>}
                        {sessionId && !isFreePlanEnd && (
                            <button type="button" onClick={report} className={SECONDARY}>
                                Report
                            </button>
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
                        <pre className="mt-1.5 max-h-56 overflow-auto rounded-[8px] border border-[#242323] bg-[#101010] px-2.5 py-2 font-mono text-[12.5px] leading-[1.55] text-[#A1A09F] whitespace-pre-wrap break-words select-text">
                            {raw}
                        </pre>
                    </Collapse>
                )}
            </div>
        </Collapse>
    )
}
