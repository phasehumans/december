import { useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import { usePluginSecrets } from '../hooks/usePluginSecrets'

import { profileAPI } from '@/features/profile/api/profile'
import { SECRETS_KEY, secretsAPI } from '@/features/profile/api/secrets'
import {
    ALL_REPOSITORIES,
    AddSecretModal,
    type AddSecretInput,
} from '@/features/profile/components/SecretDialogs'
import { useConnectedRepos } from '@/features/profile/hooks/useConnectedRepos'

/**
 * the Add secret dialog of the Secrets page, opened from a plugin with the name it needs
 * filled in (IN2, IN3). the save refreshes every secrets list, so the row stops asking
 */
export const PluginSecretModal: React.FC<{ name: string | null; onClose: () => void }> = ({
    name,
    onClose,
}) => {
    const queryClient = useQueryClient()
    const { secrets } = usePluginSecrets()
    const isOpen = name !== null
    const { data: profile } = useQuery({
        queryKey: ['profile'],
        queryFn: profileAPI.getProfile,
        enabled: isOpen,
    })
    const { repos } = useConnectedRepos({
        enabled: isOpen && Boolean(profile),
        isGithubConnected: Boolean(profile?.githubAppInstall || profile?.githubConnected),
    })
    const useInOptions = React.useMemo(
        () => [
            { value: ALL_REPOSITORIES, label: 'All repositories' },
            ...repos.map((repo) => ({ value: repo.fullName, label: repo.fullName })),
        ],
        [repos]
    )

    const save = async (input: AddSecretInput) => {
        await secretsAPI.createSecret(input)
        await queryClient.invalidateQueries({ queryKey: SECRETS_KEY })
    }

    return (
        <AddSecretModal
            isOpen={isOpen}
            secrets={secrets}
            useInOptions={useInOptions}
            initialName={name ?? undefined}
            onClose={onClose}
            onSubmit={save}
        />
    )
}
