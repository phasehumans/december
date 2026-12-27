import { RotateCw } from 'lucide-react'
import React, { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { ProfileRepositoriesSkeleton } from './ProfileSettingsSkeleton'
import { RepositorySetupModal } from './RepositorySetupModal'
import { SettingsPageHeader } from './SettingsPageHeader'
import {
    boxSurfaceClass,
    outlineButtonClass,
    textLinkClass,
    toolbarOutlineButtonClass,
} from './settingsStyles'

import { MoreMenu, SearchInput } from '@/features/connections/components/ConnectionsUi'
import { profileAPI, type GithubRepo } from '@/features/profile/api/profile'
import {
    repoKey,
    useConnectedRepos,
    type RepoHostState,
} from '@/features/profile/hooks/useConnectedRepos'
import {
    isGithubConnectRequested,
    readGithubConnectError,
} from '@/features/profile/hooks/useGithubConnection'
import {
    ListEmptyState,
    RelativeTime,
    type ListArtKind,
} from '@/features/sessions/components/ListParts'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { isSkeletonPreviewActive } from '@/shared/lib/skeletonPreview'

interface ProfileRepositoriesSettingsProps {
    isGithubConnected: boolean
    onConnectGithub: () => void
}

/** the page a repository opens on its host; only https links (B7) */
const safeRepoUrl = (url?: string | null) => (url && /^https:\/\//i.test(url) ? url : null)

const hostName = (repo: GithubRepo) => (repo.provider === 'GITLAB' ? 'GitLab' : 'GitHub')

const matchesSearch = (repo: GithubRepo, query: string) => {
    if (!query) return true
    return (
        repo.fullName.toLowerCase().includes(query) ||
        Boolean(repo.description && repo.description.toLowerCase().includes(query))
    )
}

/** one repository card (L1-B): a link to the repository, with no icons and no language */
const RepoCard: React.FC<{ repo: GithubRepo; onSetup: (repo: GithubRepo) => void }> = ({
    repo,
    onSetup,
}) => {
    // a gitlab owner can hold subgroups (a/b), so read the fields
    const name = repo.name || repo.fullName
    const owner = repo.owner?.login || repo.fullName
    const href = safeRepoUrl(repo.htmlUrl)
    const body = (
        <>
            {/* the space on the right is for the menu, which lies over the card */}
            <div className="flex items-start justify-between gap-2 pr-7">
                <div className="flex flex-col min-w-0">
                    <span className="text-[13px] font-medium text-white truncate">{name}</span>
                    <span className="text-[11.5px] text-[#8F8E8D] truncate">
                        {owner} · {hostName(repo)}
                    </span>
                </div>
                <span className="px-1.5 py-0.5 rounded border border-[#383736] text-[10px] text-[#8F8E8D] shrink-0">
                    {repo.private ? 'Private' : 'Public'}
                </span>
            </div>

            {repo.description && (
                <p className="text-[12px] text-[#8F8E8D] line-clamp-2 leading-relaxed my-2">
                    {repo.description}
                </p>
            )}

            <div className="flex items-center gap-3.5 pt-1 text-[11px] text-[#8F8E8D] mt-auto min-w-0">
                {repo.defaultBranch && <span className="truncate">{repo.defaultBranch}</span>}
                <span className="shrink-0">
                    <RelativeTime iso={repo.updatedAt} label="Updated" />
                </span>
            </div>
        </>
    )
    const cardClass = `group relative ${boxSurfaceClass} p-3.5 transition-colors duration-200 flex flex-col justify-between h-full min-h-[96px] min-w-0 outline-none`

    return (
        <div className="relative min-w-0">
            {href ? (
                <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${repo.fullName} on ${hostName(repo)}`}
                    className={`${cardClass} hover:bg-[#242424] active:bg-[#242424] focus-visible:bg-[#242424] focus-visible:border-[#5A5A5A] cursor-pointer`}
                >
                    {body}
                </a>
            ) : (
                <div className={cardClass}>{body}</div>
            )}
            {/* outside the link: a button in a link is not valid */}
            <div className="absolute right-2.5 top-2.5 flex">
                <MoreMenu
                    label={`Options for ${repo.fullName}`}
                    items={[{ label: 'Setup', onClick: () => onSetup(repo) }]}
                />
            </div>
        </div>
    )
}

/** the empty page (E1-E5): no box, the same empty state as the Sessions page */
const RepoEmptyBox: React.FC<{
    art: ListArtKind
    title: string
    children?: React.ReactNode
}> = ({ art, title, children }) => (
    <ListEmptyState art={art} title={title}>
        {children && (
            <div className="flex flex-wrap items-center justify-center gap-2">{children}</div>
        )}
    </ListEmptyState>
)

/** one grey line under the cards (L5-A): what did not load, and what to do about it */
const RepoNoteLine: React.FC<{
    text: string
    action?: { label: string; onClick: () => void }
}> = ({ text, action }) => (
    <div className="flex items-center justify-between gap-3 px-1 text-[12.5px] text-[#9A9998]">
        <span className="min-w-0">{text}</span>
        {action && (
            <button
                type="button"
                onClick={action.onClick}
                className={`${textLinkClass} shrink-0 text-[12.5px]`}
            >
                {action.label}
            </button>
        )}
    </div>
)

export const ProfileRepositoriesSettings: React.FC<ProfileRepositoriesSettingsProps> = ({
    isGithubConnected,
    onConnectGithub,
}) => {
    const [searchQuery, setSearchQuery] = useState('')
    const [setupRepo, setSetupRepo] = useState<GithubRepo | null>(null)

    // GitHub only (RP3): GitLab has no connect, reconnect or repositories on this page
    const reposQuery = useConnectedRepos({ enabled: true, isGithubConnected })
    // read once from the address, then the address is cleaned (B6)
    const [githubConnectError] = useState(() => readGithubConnectError())
    const [githubRequested] = useState(() => isGithubConnectRequested())
    const [searchParams, setSearchParams] = useSearchParams()

    useEffect(() => {
        if (!searchParams.has('github') && !searchParams.has('gitlab')) return
        const next = new URLSearchParams(searchParams)
        next.delete('github')
        next.delete('github_account')
        next.delete('gitlab')
        setSearchParams(next, { replace: true })
    }, [searchParams, setSearchParams])

    // Add from GitHub (G1-A): the install's page on GitHub opens in a new tab, and the list
    // loads again when the user comes back to this one
    const wentToGithub = useRef(false)
    const refetchRepos = reposQuery.refetch
    useEffect(() => {
        const onFocus = () => {
            if (!wentToGithub.current) return
            wentToGithub.current = false
            void refetchRepos()
        }
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
    }, [refetchRepos])
    const addFromGithub = () => {
        wentToGithub.current = true
        const url = profileAPI.getGithubConnectUrl('add')
        // no "noopener" in the call: with it window.open always answers null, and this tab
        // went to GitHub too. The new tab loses its opener on the next line
        const opened = window.open(url, '_blank')
        if (opened) opened.opener = null
        // a blocked new tab: go in this one
        else window.location.href = url
    }

    const anyConnected = isGithubConnected
    const query = searchQuery.trim().toLowerCase()
    const shownRepos = reposQuery.repos.filter((repo) => matchesSearch(repo, query))
    // the skeleton shows until the GitHub list is in
    const isLoading = reposQuery.isLoading || isSkeletonPreviewActive()

    const hostLabel = { github: 'GitHub' } as const
    const hostStates: { host: keyof typeof hostLabel; state: RepoHostState }[] = [
        { host: 'github', state: reposQuery.githubState },
    ]
    const reconnect = () => onConnectGithub()

    // L5-A: what did not load while something else did
    const noteLines: React.ReactNode[] = []
    if (!reposQuery.isError) {
        for (const { host, state } of hostStates) {
            if (state === 'reconnect') {
                noteLines.push(
                    <RepoNoteLine
                        key={`${host}-reconnect`}
                        text={`${hostLabel[host]} needs to be connected again.`}
                        action={{ label: 'Reconnect', onClick: reconnect }}
                    />
                )
            } else if (state === 'error') {
                noteLines.push(
                    <RepoNoteLine
                        key={`${host}-error`}
                        text={`${hostLabel[host]} repositories could not load.`}
                        action={{ label: 'Try again', onClick: () => reposQuery.refetch() }}
                    />
                )
            }
        }
        for (const account of reposQuery.unavailableAccounts) {
            noteLines.push(
                <RepoNoteLine
                    key={`unavailable-${account}`}
                    text={`Repositories of ${account} could not load.`}
                    action={{ label: 'Add from GitHub', onClick: addFromGithub }}
                />
            )
        }
        for (const account of reposQuery.partialAccounts) {
            noteLines.push(
                <RepoNoteLine
                    key={`partial-${account}`}
                    text={`Some repositories of ${account} could not load.`}
                    action={{ label: 'Try again', onClick: () => reposQuery.refetch() }}
                />
            )
        }
        if (reposQuery.isTruncated) {
            noteLines.push(
                <RepoNoteLine key="truncated" text="Showing the first 1,000 repositories." />
            )
        }
    }

    const firstFailedHost = hostStates.find(({ state }) => state === 'reconnect')?.host

    const renderBody = () => {
        if (isLoading) return <ProfileRepositoriesSkeleton />

        if (!anyConnected) {
            return (
                // the only place to connect GitHub on this page (RP1)
                <RepoEmptyBox art="connect" title="Connect GitHub to see your repositories">
                    <button type="button" onClick={onConnectGithub} className={outlineButtonClass}>
                        Connect GitHub
                    </button>
                </RepoEmptyBox>
            )
        }

        // every connected host failed (E4, E5)
        if (reposQuery.isError) {
            if (firstFailedHost) {
                return (
                    <RepoEmptyBox
                        art="connect"
                        title={`${hostLabel[firstFailedHost]} needs to be connected again`}
                    >
                        <button type="button" onClick={reconnect} className={outlineButtonClass}>
                            Reconnect {hostLabel[firstFailedHost]}
                        </button>
                    </RepoEmptyBox>
                )
            }
            return (
                <RepoEmptyBox art="loadError" title="Could not load repositories">
                    <button
                        type="button"
                        onClick={() => reposQuery.refetch()}
                        className={outlineButtonClass}
                    >
                        Try again
                    </button>
                </RepoEmptyBox>
            )
        }

        if (reposQuery.repos.length === 0) {
            // with a host that failed, the lines below say what is missing
            if (noteLines.length > 0) return null
            return (
                <RepoEmptyBox art="repositories" title="No repositories yet">
                    {isGithubConnected && (
                        <button
                            type="button"
                            onClick={addFromGithub}
                            className={outlineButtonClass}
                        >
                            Add from GitHub
                        </button>
                    )}
                </RepoEmptyBox>
            )
        }

        if (shownRepos.length === 0) {
            return <RepoEmptyBox art="noResults" title="No repositories match" />
        }

        return (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {shownRepos.map((repo) => (
                    <RepoCard key={repoKey(repo)} repo={repo} onSetup={setSetupRepo} />
                ))}
            </div>
        )
    }

    return (
        <div className="flex flex-col w-full max-w-[772px] text-[#D6D5C9]">
            <SettingsPageHeader
                title="Repositories"
                subtitle={
                    <>
                        Repositories December can work in. Use one as{' '}
                        <span className="text-[#87B2F4]">@repos:name</span>.
                    </>
                }
            />

            <section className="flex flex-col" aria-label="Repositories">
                <div className="flex flex-col gap-4">
                    {/* nothing connected: no toolbar (L2-A) */}
                    {anyConnected && (
                        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
                            {/* the search of every list page (L6) */}
                            <SearchInput
                                value={searchQuery}
                                onChange={(value) => setSearchQuery(value.slice(0, 200))}
                                placeholder="Search repositories"
                            />

                            {/* phones keep the buttons on their own line under search (L4-B) */}
                            <div className="flex items-center gap-2">
                                <Tooltip position="top" content="Refresh repositories">
                                    <button
                                        type="button"
                                        onClick={() => reposQuery.refetch()}
                                        aria-label="Refresh repositories"
                                        className="btn-press p-2 rounded-lg border border-[#383736] hover:bg-[#242323] text-[#8F8E8D] hover:text-[#D6D5C9] transition-colors cursor-pointer"
                                    >
                                        <RotateCw
                                            className={`w-3.5 h-3.5 ${reposQuery.isRefetching ? 'animate-spin' : ''}`}
                                        />
                                    </button>
                                </Tooltip>
                                {isGithubConnected && (
                                    <button
                                        type="button"
                                        onClick={addFromGithub}
                                        className={`${toolbarOutlineButtonClass} flex-1 md:flex-initial`}
                                    >
                                        Add from GitHub
                                    </button>
                                )}
                            </div>
                        </div>
                    )}

                    {githubConnectError && !githubRequested && (
                        <p role="alert" className="text-[12.5px] text-[#F87171]">
                            {githubConnectError}
                        </p>
                    )}
                    {githubRequested && githubConnectError && (
                        <p className="text-[12.5px] text-[#9A9998]">{githubConnectError}</p>
                    )}

                    {renderBody()}

                    {!isLoading && anyConnected && noteLines.length > 0 && (
                        <div className="flex flex-col gap-1.5">{noteLines}</div>
                    )}
                </div>
            </section>

            {setupRepo && (
                <RepositorySetupModal repo={setupRepo} onClose={() => setSetupRepo(null)} />
            )}
        </div>
    )
}
