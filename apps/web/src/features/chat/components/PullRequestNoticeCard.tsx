import React from 'react'

import type { PullRequestNotice } from '@december/shared/pull-request-notice'

import { profileAPI } from '@/features/profile/api/profile'
import { useGithubConnection } from '@/features/profile/hooks/useGithubConnection'
import { sessionAPI } from '@/features/sessions/api/session'
import { ButtonSpinner } from '@/shared/components/ui/ButtonSpinner'
import { primaryButtonClass } from '@/shared/components/ui/buttonStyles'
import { NEW_SESSION_REQUEST_EVENT } from '@/shared/lib/appEvents'
import { cn } from '@/shared/lib/utils'

const PRIMARY = cn(primaryButtonClass, 'btn-press shrink-0 border border-[#EDEDED]')

const Card: React.FC<{ title: string; detail?: string; children?: React.ReactNode }> = ({
    title,
    detail,
    children,
}) => (
    <div
        data-pr-notice-card
        className="my-1 flex flex-col gap-[3px] rounded-[10px] border border-[#2A2928] bg-[#181818] px-3 py-2.5 font-sans"
    >
        <div className="text-[13.5px] font-medium leading-[1.5] text-[#EDEDED] break-words">
            {title}
        </div>
        {detail && (
            <div className="text-[13px] leading-[1.55] text-[#8E8D8C] break-words">{detail}</div>
        )}
        {children && <div className="mt-[7px] flex flex-wrap items-center gap-2">{children}</div>}
    </div>
)

/**
 * G1-A: the pull request tool found no access to push. Connect opens the GitHub (or GitLab)
 * connect page and comes back here; once connected, "Open pull request" pushes the work and
 * opens the pull request the user asked for.
 */
const ConnectCard: React.FC<{ host: 'GitHub' | 'GitLab'; sessionId?: string | null }> = ({
    host,
    sessionId,
}) => {
    const github = useGithubConnection(host === 'GitHub')
    const [state, setState] = React.useState<'idle' | 'busy' | 'sent'>('idle')
    const [note, setNote] = React.useState<string | null>(null)
    // GitLab has no quick "connected" answer here: its card always offers both
    const connected = host === 'GitHub' ? github.isReady && github.isConnected : null

    const openPullRequest = async () => {
        if (!sessionId || state !== 'idle') return
        setState('busy')
        setNote(null)
        try {
            await sessionAPI.retryPush(sessionId)
            setState('sent')
        } catch (cause) {
            setState('idle')
            setNote(
                cause instanceof Error && cause.message
                    ? cause.message
                    : 'Something went wrong. Try again.'
            )
        }
    }

    const connectUrl = host === 'GitHub' ? github.connectUrl : profileAPI.getGitlabConnectUrl()
    const connect = (
        <button
            type="button"
            onClick={() => window.location.assign(connectUrl)}
            className={PRIMARY}
        >
            Connect {host}
        </button>
    )
    const open = sessionId && (
        <button
            type="button"
            onClick={() => void openPullRequest()}
            disabled={state !== 'idle'}
            aria-busy={state !== 'idle'}
            className={PRIMARY}
        >
            {/* review C10: the spinner and "…" from the click, as "Creating…" */}
            {state === 'idle' ? (
                'Open pull request'
            ) : (
                <>
                    <ButtonSpinner />
                    Opening pull request…
                </>
            )}
        </button>
    )

    if (host === 'GitHub' && !github.isReady) {
        return <Card title="Connect GitHub to open the pull request" />
    }
    return (
        <Card
            title={connected ? `${host} connected` : `Connect ${host} to open the pull request`}
            detail={
                connected
                    ? 'December can push this work now.'
                    : 'Your work stays in this computer until then.'
            }
        >
            {connected === false ? connect : open}
            {connected === null && connect}
            {note && <span className="text-[12.5px] text-[#8E8D8C]">{note}</span>}
        </Card>
    )
}

/** G2-C: the session has no repo, so there is no pull request to open */
const NoRepoCard: React.FC = () => (
    <Card
        title="This session has no repository"
        detail="A pull request needs a repository. Start a session on one."
    >
        <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent(NEW_SESSION_REQUEST_EVENT))}
            className={PRIMARY}
        >
            New session on a repository
        </button>
    </Card>
)

/** the card a pull request step shows when no pull request could be opened */
export const PullRequestNoticeCard: React.FC<{
    notice: PullRequestNotice
    sessionId?: string | null
}> = ({ notice, sessionId }) =>
    notice.kind === 'no_repo' ? (
        <NoRepoCard />
    ) : (
        <ConnectCard host={notice.host} sessionId={sessionId} />
    )
