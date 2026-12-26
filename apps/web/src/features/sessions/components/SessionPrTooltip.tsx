import { Gitlab } from 'lucide-react'
import React, { useLayoutEffect, useRef, useState } from 'react'

import type { BackendSession } from '@/features/sessions/api/session'

import {
    GIT_HOST_LABELS,
    PULL_REQUEST_STATE_CLASS,
    PULL_REQUEST_STATE_LABELS,
    pullRequestUrlOf,
    repoNameOf,
} from '@/features/pullrequests/lib/pullRequests'
import { MetaDot } from '@/features/sessions/components/ListParts'
import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
import { Icons } from '@/shared/components/ui/Icons'
import { cn } from '@/shared/lib/utils'

interface SessionPrTooltipProps {
    session: BackendSession
}

/**
 * the #number chip on a session row, coloured by pull request state. on hover (desktop) a
 * small card shows the title, repository, branch and state. only saved values are shown:
 * no line counts, no made-up branch, no link when the pull request url is unknown.
 */
export const SessionPrTooltip: React.FC<SessionPrTooltipProps> = ({ session }) => {
    const [isOpen, setIsOpen] = useState(false)
    const [copied, setCopied] = useState(false)
    const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    // review M3: a card that would run out of the screen on the right opens to the left
    const cardRef = useRef<HTMLDivElement | null>(null)
    const [opensLeft, setOpensLeft] = useState(false)
    useLayoutEffect(() => {
        if (!isOpen) {
            setOpensLeft(false)
            return
        }
        const card = cardRef.current
        if (!card) return
        // the page can have a zoom: both edges are read the same way
        const edge = document.body.getBoundingClientRect().right
        if (card.getBoundingClientRect().right > edge - 8) setOpensLeft(true)
    }, [isOpen])

    if (!session.prNumber) return null

    // review M3: the name and the mark of the host of this pull request
    const isGitlab = session.gitProvider === 'GITLAB'
    const host = GIT_HOST_LABELS[isGitlab ? 'GITLAB' : 'GITHUB']
    const HostMark = isGitlab ? Gitlab : Icons.Github

    const state = session.prState ?? 'open'
    const url = pullRequestUrlOf(session)
    const repo = repoNameOf(session)
    const shortRepo = repo ? repo.split('/').pop() : null
    // only the branch of the pull request: session.branch is the base branch
    const branch = session.prBranch ?? null
    const title = session.prTitle || session.title || `Pull request #${session.prNumber}`

    const show = () => {
        if (timeoutRef.current) clearTimeout(timeoutRef.current)
        setIsOpen(true)
    }
    const hide = () => {
        timeoutRef.current = setTimeout(() => setIsOpen(false), 150)
    }

    const openGithub = (e: React.MouseEvent) => {
        e.stopPropagation()
        e.preventDefault()
        if (url) window.open(url, '_blank', 'noopener,noreferrer')
    }

    const copyBranch = (e: React.MouseEvent) => {
        e.stopPropagation()
        e.preventDefault()
        if (!branch) return
        void navigator.clipboard.writeText(branch).then(
            () => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
            },
            () => {
                // Intentionally swallowed: the browser refused clipboard access, nothing to show
            }
        )
    }

    const chipClass = cn(
        'flex items-center gap-1 rounded-md bg-[#202020] px-2 py-0.5 text-[11px] font-medium tabular-nums select-none whitespace-nowrap',
        PULL_REQUEST_STATE_CLASS[state]
    )

    return (
        <div
            className="relative inline-flex items-center"
            onMouseEnter={show}
            onMouseLeave={hide}
            onClick={(e) => e.stopPropagation()}
        >
            {url ? (
                <button
                    type="button"
                    onClick={openGithub}
                    className={cn(
                        chipClass,
                        'cursor-pointer hover:bg-[#272727] active:bg-[#272727] transition-colors'
                    )}
                    aria-label={`Open pull request ${session.prNumber} on ${host}`}
                >
                    <Icons.GitPullRequest className="h-3 w-3" />#{session.prNumber}
                </button>
            ) : (
                <span className={chipClass}>
                    <Icons.GitPullRequest className="h-3 w-3" />#{session.prNumber}
                </span>
            )}

            {isOpen && (
                <div
                    ref={cardRef}
                    data-testid="session-pr-card"
                    className={cn(
                        'hidden md:flex absolute top-full mt-1 z-50 w-[290px] flex-col gap-0.5 rounded-xl border border-[#2F2F2F] bg-[#1E1E1E] px-2.5 py-1.5 shadow-2xl animate-popover-in',
                        opensLeft ? 'right-0' : 'left-0'
                    )}
                    onMouseEnter={show}
                    onMouseLeave={hide}
                >
                    <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-[12.5px] font-medium text-[#E1E1E1] leading-snug">
                            {title}
                        </span>
                        {(branch || url) && (
                            <div className="flex items-center gap-0.5 shrink-0 bg-[#262626]/90 border border-[#333333] rounded-md p-0.5">
                                {branch && (
                                    <button
                                        type="button"
                                        onClick={copyBranch}
                                        className={cn(
                                            iconButtonClass,
                                            'h-5 w-5 text-[#8F8E8D] hover:text-white'
                                        )}
                                        aria-label={
                                            copied ? 'Branch name copied' : 'Copy branch name'
                                        }
                                        title={copied ? 'Copied' : 'Copy branch name'}
                                    >
                                        {copied ? (
                                            <Icons.Check className="h-3 w-3 text-[#EDEDED]" />
                                        ) : (
                                            <Icons.Copy className="h-3 w-3" />
                                        )}
                                    </button>
                                )}
                                {url && (
                                    <button
                                        type="button"
                                        onClick={openGithub}
                                        className={cn(
                                            iconButtonClass,
                                            'h-5 w-5 text-[#8F8E8D] hover:text-white'
                                        )}
                                        aria-label={`Open on ${host}`}
                                        title={`Open on ${host}`}
                                    >
                                        <HostMark className="h-3 w-3" />
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                    <div className="flex items-center gap-1 min-w-0 text-[11px] leading-tight text-[#8F8E8D]">
                        <Icons.GitPullRequest
                            className={cn('w-3 h-3 shrink-0', PULL_REQUEST_STATE_CLASS[state])}
                        />
                        <span className="truncate shrink-0">
                            {shortRepo ? `${shortRepo} ` : ''}#{session.prNumber}
                        </span>
                        {branch && (
                            <>
                                <MetaDot />
                                <span className="truncate font-mono text-[10.5px] text-[#8F8E8D]">
                                    {branch}
                                </span>
                            </>
                        )}
                        <MetaDot />
                        <span className={cn('shrink-0', PULL_REQUEST_STATE_CLASS[state])}>
                            {PULL_REQUEST_STATE_LABELS[state]}
                        </span>
                    </div>
                </div>
            )}
        </div>
    )
}
