import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { profileAPI } from '@/features/profile/api/profile'

const inUseError = (account: string) =>
    `GitHub is connected to ${account}. Sign in with that account, or remove the December app on GitHub and connect again.`

// the server sends an install it could not link back with ?github=<reason>
const CONNECT_ERRORS: Record<string, string> = {
    in_use: inUseError('another December account'),
    unverified:
        'December could not confirm this GitHub install. Remove the December app on GitHub, then connect again.',
    not_owner:
        'Only an owner of this GitHub account can connect it. Ask an owner to connect it, or install December on your own account.',
    signed_out: 'You were signed out. Sign in, then connect GitHub again.',
    requested: 'GitHub sent your request to the organization owner to approve.',
}

// the account that holds the install, as the server masks it (c***@example.com). anyone can
// write an address, so no other text is shown
const MASKED_EMAIL = /^[^\s@]\*{3}@[a-z0-9.-]{1,253}$/i

const pageSearch = () => (typeof window === 'undefined' ? '' : window.location.search)

/** true when GitHub sent the install to an organization owner to approve: a note, not an error */
export const isGithubConnectRequested = (search = pageSearch()): boolean =>
    new URLSearchParams(search).get('github') === 'requested'

/** why the last GitHub connect failed, from the page address; null when it did not */
export const readGithubConnectError = (search = pageSearch()): string | null => {
    const params = new URLSearchParams(search)
    const reason = params.get('github')
    const account = params.get('github_account')
    if (reason === 'in_use' && account && MASKED_EMAIL.test(account)) return inUseError(account)
    return reason ? (CONNECT_ERRORS[reason] ?? null) : null
}

/**
 * Whether the user has connected GitHub. `isReady` is false until both answers are in,
 * so a "not connected" hint never shows for a moment to a user who is connected.
 */
export const useGithubConnection = (enabled: boolean) => {
    const [connectError] = useState(() => readGithubConnectError())
    const profile = useQuery({
        queryKey: ['profile'],
        queryFn: profileAPI.getProfile,
        enabled,
    })
    const quickInfo = useQuery({
        queryKey: ['quickinfo'],
        queryFn: profileAPI.getQuickInfo,
        enabled,
    })

    const isReady =
        enabled && profile.data !== undefined && !profile.isFetching && !quickInfo.isLoading
    const isConnected = Boolean(
        profile.data?.githubAppInstall ||
        profile.data?.githubConnected ||
        quickInfo.data?.githubConnected
    )

    return {
        isReady,
        isConnected,
        connectUrl: profileAPI.getGithubConnectUrl(),
        /** why the last connect failed, from the page address; null when it did not */
        connectError,
    }
}
