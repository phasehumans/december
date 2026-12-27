import React, { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useBillingOverview } from '@/features/billing/hooks/useBillingData'
import { newSessionGate } from '@/features/billing/lib/creditsBlock'
import {
    clearGithubConnectStarted,
    hasGithubConnectStarted,
    markGithubConnectStarted,
    onRepoPicked,
    openRepoList,
} from '@/features/home/githubConnected'
import { useModelSelection } from '@/features/home/model-selection'
import { AddCreditsModal } from '@/features/profile/components/AddCreditsModal'
import { useByokList } from '@/features/profile/hooks/useByokData'
import { useGithubConnection } from '@/features/profile/hooks/useGithubConnection'
import { useGitlabConnection } from '@/features/profile/hooks/useGitlabConnection'
import { formatUsd } from '@/shared/lib/format'

interface HomeAction {
    label: string
    href?: string
    onClick?: () => void
}

interface HomeStatus {
    text: string
    actions: HomeAction[]
}

/**
 * One line under the Home prompt box, as wide as the box and tucked behind its bottom
 * edge. It shows the one thing that needs action, and nothing when nothing does.
 * Order: no git host connected (it asks for GitHub), then too few credits to start, then
 * once, after GitHub connects, the next step.
 */
export const HomeStatusStrip: React.FC = () => {
    const [isCreditsOpen, setIsCreditsOpen] = useState(false)
    const github = useGithubConnection(true)
    const gitlab = useGitlabConnection(true)
    const { data: overview } = useBillingOverview(true)
    const billingSource = useModelSelection((s) => s.source)
    const lastOwnKey = useModelSelection((s) => s.lastOwnKey)
    const selectModel = useModelSelection((s) => s.select)
    const { data: byokData } = useByokList(true)
    const [searchParams, setSearchParams] = useSearchParams()
    const [isBackFromGithub, setIsBackFromGithub] = useState(hasGithubConnectStarted)

    // the reason of a failed connect is read once (useGithubConnection), then the address is
    // cleaned, so a reload shows the normal line
    useEffect(() => {
        if (!searchParams.has('github') && !searchParams.has('github_account')) return
        const next = new URLSearchParams(searchParams)
        next.delete('github')
        next.delete('github_account')
        setSearchParams(next, { replace: true })
    }, [searchParams, setSearchParams])

    // the "connected" line shows on this visit only, and goes when a repository is picked
    useEffect(() => {
        clearGithubConnectStarted()
        return onRepoPicked(() => setIsBackFromGithub(false))
    }, [])

    // with a saved key the user can go on without credits
    const switchToOwnKey = () => {
        const credentials = byokData?.credentials || []
        const remembered =
            lastOwnKey &&
            credentials.some(
                (c) => c.provider === lastOwnKey.provider && c.models.includes(lastOwnKey.model)
            )
        const first = credentials[0]
        if (remembered && lastOwnKey) selectModel({ ...lastOwnKey, source: 'OWN_KEY' })
        else if (first)
            selectModel({ model: first.defaultModel, provider: first.provider, source: 'OWN_KEY' })
    }

    const balance = overview?.creditBalance ?? 0
    // the same rule as Send: under the start minimum with no free plan, a session cannot start
    const needsCredits =
        // a run on the user's own key does not need December credits
        billingSource !== 'OWN_KEY' &&
        overview !== undefined &&
        (balance <= 0 || newSessionGate({ source: billingSource, overview }) === 'blocked')

    let status: HomeStatus | null = null
    // a user with GitLab connected has a git host: only a user with neither is asked. a failed
    // GitLab read is ready and not connected, so it does not hide the line
    if (github.isReady && gitlab.isReady && !github.isConnected && !gitlab.isConnected) {
        status = {
            // a prompt runs without GitHub too, so the line says what the user gets
            text: github.connectError ?? 'Work on your own repositories',
            actions: [
                {
                    label: github.connectError ? 'Connect' : 'Connect GitHub',
                    href: github.connectUrl,
                    onClick: markGithubConnectStarted,
                },
            ],
        }
    } else if (needsCredits) {
        status = {
            text: `Credits: ${formatUsd(Math.max(0, balance))}`,
            actions: [
                ...((byokData?.credentials.length ?? 0) > 0
                    ? [{ label: 'Use your key', onClick: switchToOwnKey }]
                    : []),
                { label: 'Add credits', onClick: () => setIsCreditsOpen(true) },
            ],
        }
    } else if (isBackFromGithub && github.isReady && github.isConnected) {
        status = {
            text: 'GitHub is connected',
            actions: [{ label: 'Choose a repository', onClick: openRepoList }],
        }
    }

    // A25: a 16px line to look at; on a touch screen it takes taps from the prompt box above
    // down to the tabs under the line
    const actionClass =
        'relative tap-area [--tap-t:12px] [--tap-b:18px] [--tap-l:8px] [--tap-r:8px] shrink-0 text-[#D6D5D4] hover:text-white transition-colors outline-none cursor-pointer'

    return (
        <>
            {status && (
                <div
                    data-testid="home-status-strip"
                    // R3: a menu of the box opens over this line, so the line steps aside for it
                    className="[*:has([data-prompt-box]_[data-prompt-menu])>&]:invisible -mt-[18px] flex items-start justify-between gap-3 rounded-b-[17px] border border-[#262626] bg-[#171717] px-5 pt-[23px] pb-[5px] text-[12px] leading-4 font-medium text-[#7B7A79]"
                >
                    {/* a long reason takes more lines: its end says what to do */}
                    <span className="min-w-0 break-words">{status.text}</span>
                    <span className="flex shrink-0 items-center gap-4">
                        {status.actions.map((action) =>
                            action.href ? (
                                <a
                                    key={action.label}
                                    href={action.href}
                                    onClick={action.onClick}
                                    className={actionClass}
                                >
                                    {action.label}
                                </a>
                            ) : (
                                <button
                                    key={action.label}
                                    type="button"
                                    onClick={action.onClick}
                                    className={actionClass}
                                >
                                    {action.label}
                                </button>
                            )
                        )}
                    </span>
                </div>
            )}
            {/* apart from the line, in one fixed place: a payment takes the line away while the
                dialog still shows what was added */}
            {isCreditsOpen && <AddCreditsModal onClose={() => setIsCreditsOpen(false)} />}
        </>
    )
}
