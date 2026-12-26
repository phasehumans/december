import React, { useState } from 'react'

import { useBillingOverview } from '@/features/billing/hooks/useBillingData'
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
 * Order: no git host connected (it asks for GitHub), then no credits.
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

    let status: HomeStatus | null = null
    // a user with GitLab connected has a git host: only a user with neither is asked. a failed
    // GitLab read is ready and not connected, so it does not hide the line
    if (github.isReady && gitlab.isReady && !github.isConnected && !gitlab.isConnected) {
        status = {
            text: github.connectError ?? 'GitHub is not connected',
            actions: [{ label: 'Connect', href: github.connectUrl }],
        }
    } else if (
        // a run on the user's own key does not need December credits
        billingSource !== 'OWN_KEY' &&
        overview !== undefined &&
        (overview.creditBalance ?? 0) <= 0
    ) {
        status = {
            text: `Credits: ${formatUsd(0)}`,
            actions: [
                ...((byokData?.credentials.length ?? 0) > 0
                    ? [{ label: 'Use your key', onClick: switchToOwnKey }]
                    : []),
                { label: 'Add credits', onClick: () => setIsCreditsOpen(true) },
            ],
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
                    className="[*:has([data-prompt-box]_[data-prompt-menu])>&]:invisible -mt-[18px] flex items-center justify-between gap-3 rounded-b-[17px] border border-[#262626] bg-[#171717] px-5 pt-[23px] pb-[5px] text-[12px] leading-4 font-medium text-[#7B7A79]"
                >
                    <span className="truncate">{status.text}</span>
                    <span className="flex shrink-0 items-center gap-4">
                        {status.actions.map((action) =>
                            action.href ? (
                                <a key={action.label} href={action.href} className={actionClass}>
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
