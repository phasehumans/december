import { useQuery } from '@tanstack/react-query'
import React from 'react'

import { useGithubConnection } from '@/features/profile/hooks/useGithubConnection'
import { sessionAPI } from '@/features/sessions/api/session'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { cn } from '@/shared/lib/utils'

const CHIP =
    'max-w-[260px] shrink-0 truncate rounded-md bg-[#1E1E1E] px-2 py-0.5 text-[11.5px] font-medium text-[#A3A2A1] select-none'

/**
 * G3-A (chat sync review J2pTME27uV1bPqFvB3KdBc): the repo of the session beside its title.
 * "owner/name · branch", "No repository" when it has none, and "GitHub not connected" when the
 * repo is on GitHub and December has no access (a click connects).
 */
export const WorkspaceRepoChip: React.FC<{ sessionId: string | null }> = ({ sessionId }) => {
    const { data: session } = useQuery({
        queryKey: ['session', sessionId],
        queryFn: () => (sessionId ? sessionAPI.getSession(sessionId) : null),
        enabled: Boolean(sessionId),
    })
    const owner = session?.githubRepoOwner
    const name = session?.githubRepoName
    const hasRepo = Boolean(owner && name)
    const onGithub = hasRepo && (session?.gitProvider ?? 'GITHUB') === 'GITHUB'
    const github = useGithubConnection(onGithub)

    if (!session) return null
    if (!hasRepo) return <span className={CHIP}>No repository</span>
    if (onGithub && github.isReady && !github.isConnected) {
        return (
            <Tooltip content="Connect GitHub so December can push" position="bottom">
                <button
                    type="button"
                    onClick={() => window.location.assign(github.connectUrl)}
                    className={cn(
                        CHIP,
                        'cursor-pointer text-[#C9A66B] hover:bg-[#252525] active:bg-[#252525]'
                    )}
                >
                    GitHub not connected
                </button>
            </Tooltip>
        )
    }
    const branch = session.prBranch || session.pushedBranch || session.branch
    const label = branch ? `${owner}/${name} · ${branch}` : `${owner}/${name}`
    const url = session.githubRepoUrl
    return url ? (
        <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className={cn(
                CHIP,
                'hover:bg-[#252525] active:bg-[#252525] hover:text-[#D6D5D4] transition-colors'
            )}
        >
            {label}
        </a>
    ) : (
        <span className={CHIP}>{label}</span>
    )
}
