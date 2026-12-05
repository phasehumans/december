import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight } from 'lucide-react'
import React from 'react'

import { SettingsSectionHeading } from './SettingsPageHeader'
import { outlineButtonClass } from './settingsStyles'

import {
    ConfirmModal,
    ListBox,
    ListRow,
    ListRows,
    LogoTile,
    Spinner,
} from '@/features/connections/components/ConnectionsUi'
import { profileAPI } from '@/features/profile/api/profile'
import { GITLAB_STATUS_KEY } from '@/features/profile/hooks/useGitlabConnection'
import { apiErrorMessage } from '@/shared/lib/apiErrorMessage'
import { cn } from '@/shared/lib/utils'

// the accounts the repositories come from (U7-A). this was the Apps tab of Connections

const GITHUB_INSTALLATIONS_URL = 'https://github.com/settings/installations'

const ConnectButton: React.FC<{ host: string; isPending: boolean; onClick: () => void }> = ({
    host,
    isPending,
    onClick,
}) => (
    <button
        type="button"
        aria-label={`Connect ${host}`}
        onClick={onClick}
        disabled={isPending}
        className={cn(outlineButtonClass, 'flex items-center gap-1.5 disabled:opacity-50')}
    >
        {isPending ? (
            <>
                <Spinner />
                Connecting
            </>
        ) : (
            'Connect'
        )}
    </button>
)

const AccountRow: React.FC<{
    logo: 'github' | 'gitlab'
    name: string
    username?: string | null
    children: React.ReactNode
}> = ({ logo, name, username, children }) => (
    <ListRow>
        <LogoTile logo={logo} name={name} />
        <span className="flex-1 min-w-0 flex flex-col">
            <span className="truncate text-[#D6D5C9]">{name}</span>
            {username && <span className="text-[12px] text-[#7B7A79] truncate">{username}</span>}
        </span>
        {children}
    </ListRow>
)

export const RepositoryAccounts: React.FC<{
    isGithubConnected: boolean
    githubUsername?: string | null
    onConnectGithub: () => void
    gitlab: {
        isAvailable: boolean
        isConnected: boolean
        username: string | null
        connectUrl: (returnPath?: string) => string
    }
}> = ({ isGithubConnected, githubUsername, onConnectGithub, gitlab }) => {
    const queryClient = useQueryClient()
    const [isConnectingGithub, setIsConnectingGithub] = React.useState(false)
    const [isConnectingGitlab, setIsConnectingGitlab] = React.useState(false)
    const [isConfirmingDisconnect, setIsConfirmingDisconnect] = React.useState(false)
    const disconnectGitlab = useMutation({
        mutationFn: profileAPI.disconnectGitlab,
        onSuccess: async () => {
            queryClient.removeQueries({ queryKey: ['gitlab-repos'] })
            await queryClient.invalidateQueries({ queryKey: GITLAB_STATUS_KEY })
        },
    })

    const connectGithub = () => {
        setIsConnectingGithub(true)
        onConnectGithub()
    }
    const connectGitlab = () => {
        setIsConnectingGitlab(true)
        window.location.href = gitlab.connectUrl('/settings/repositories')
    }

    return (
        <section className="flex flex-col" aria-label="Accounts">
            <SettingsSectionHeading
                title="Accounts"
                description="Where your repositories come from."
            />
            <ListBox>
                <ListRows>
                    <AccountRow
                        logo="github"
                        name="GitHub"
                        username={isGithubConnected ? githubUsername : null}
                    >
                        {isGithubConnected ? (
                            <a
                                href={GITHUB_INSTALLATIONS_URL}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label="Manage GitHub"
                                className={cn(outlineButtonClass, 'flex items-center gap-1.5')}
                            >
                                Manage
                                <ArrowUpRight className="w-3.5 h-3.5 text-[#7B7A79]" />
                            </a>
                        ) : (
                            <ConnectButton
                                host="GitHub"
                                isPending={isConnectingGithub}
                                onClick={connectGithub}
                            />
                        )}
                    </AccountRow>
                    {/* gitlab shows once the server has its app (#645) */}
                    {gitlab.isAvailable && (
                        <AccountRow
                            logo="gitlab"
                            name="GitLab"
                            username={gitlab.isConnected ? gitlab.username : null}
                        >
                            {gitlab.isConnected ? (
                                <button
                                    type="button"
                                    aria-label="Disconnect GitLab"
                                    onClick={() => setIsConfirmingDisconnect(true)}
                                    disabled={disconnectGitlab.isPending}
                                    className={cn(
                                        outlineButtonClass,
                                        'flex items-center gap-1.5 disabled:opacity-50'
                                    )}
                                >
                                    {disconnectGitlab.isPending ? (
                                        <>
                                            <Spinner />
                                            Disconnecting
                                        </>
                                    ) : (
                                        'Disconnect'
                                    )}
                                </button>
                            ) : (
                                <ConnectButton
                                    host="GitLab"
                                    isPending={isConnectingGitlab}
                                    onClick={connectGitlab}
                                />
                            )}
                        </AccountRow>
                    )}
                </ListRows>
            </ListBox>
            {disconnectGitlab.isError && (
                <p role="alert" className="mt-2.5 text-[12.5px] text-red-400">
                    {apiErrorMessage(disconnectGitlab.error, 'Could not disconnect')}
                </p>
            )}
            <ConfirmModal
                isOpen={isConfirmingDisconnect}
                title="Disconnect GitLab?"
                body="Sessions can no longer clone or push to your GitLab repositories."
                confirmLabel="Disconnect"
                onClose={() => setIsConfirmingDisconnect(false)}
                onConfirm={() => {
                    setIsConfirmingDisconnect(false)
                    disconnectGitlab.mutate()
                }}
            />
        </section>
    )
}
