import type { ProfileTab } from '@/app/types'
import type { FetchQueryOptions, QueryClient } from '@tanstack/react-query'

import { billingAPI } from '@/features/billing/api/billing'
import { billingQueryKeys } from '@/features/billing/hooks/useBillingData'
import {
    FIRST_PAGE,
    SPEND_DAYS,
    recentSpendParams,
    startOfDays,
    usageParams,
} from '@/features/billing/lib/historyRanges'
import { connectionsAPI } from '@/features/connections/api/connections'
import { memoryAPI } from '@/features/connections/api/memory'
import { pluginsAPI } from '@/features/connections/api/plugins'
import { CONNECTIONS_MEMORY_KEY } from '@/features/connections/hooks/useAccountContext'
import {
    CONNECTIONS_MCPS_KEY,
    CONNECTIONS_SKILLS_KEY,
} from '@/features/connections/hooks/useConnectionsData'
import {
    CONNECTIONS_MARKETPLACE_KEY,
    CONNECTIONS_PLUGINS_KEY,
} from '@/features/connections/hooks/usePlugins'
import { byokAPI } from '@/features/profile/api/byok'
import { profileAPI } from '@/features/profile/api/profile'
import { sandboxAPI } from '@/features/profile/api/sandbox'
import { SECRETS_LIST_KEY, secretsAPI } from '@/features/profile/api/secrets'
import { TEAM_QUERY_KEY, teamAPI } from '@/features/profile/api/team'
import { byokQueryKey } from '@/features/profile/hooks/useByokData'
import {
    PULL_REQUEST_SETTINGS_KEY,
    RUNNING_SANDBOXES_KEY,
    SANDBOX_SETTINGS_KEY,
    SIGNED_IN_SESSIONS_KEY,
} from '@/features/profile/lib/queryKeys'
import { isTeamsEnabled } from '@/features/profile/lib/teams'

/** a copy younger than this is not read again */
const FRESH_MS = 30_000

type Read = Pick<FetchQueryOptions, 'queryKey' | 'queryFn'>

/**
 * S1: what each settings page reads. Repositories is not here: Home and the prompt box have
 * the list already, and a full list can be 10 calls to GitHub.
 */
const TAB_READS: Partial<Record<ProfileTab, () => Read[]>> = {
    Account: () => [{ queryKey: SIGNED_IN_SESSIONS_KEY, queryFn: profileAPI.listSignedInSessions }],
    Connections: () => [
        { queryKey: CONNECTIONS_PLUGINS_KEY, queryFn: pluginsAPI.listPlugins },
        { queryKey: CONNECTIONS_MARKETPLACE_KEY, queryFn: pluginsAPI.listMarketplace },
        { queryKey: CONNECTIONS_SKILLS_KEY, queryFn: connectionsAPI.listSkills },
        { queryKey: CONNECTIONS_MCPS_KEY, queryFn: connectionsAPI.listMcpServers },
        { queryKey: CONNECTIONS_MEMORY_KEY, queryFn: memoryAPI.listMemories },
    ],
    PullRequests: () => [
        { queryKey: PULL_REQUEST_SETTINGS_KEY, queryFn: profileAPI.getPullRequestSettings },
    ],
    Sandbox: () => [
        { queryKey: SANDBOX_SETTINGS_KEY, queryFn: sandboxAPI.getSettings },
        { queryKey: RUNNING_SANDBOXES_KEY, queryFn: sandboxAPI.getRunning },
    ],
    // the names only: a value is read when the user opens it
    Secrets: () => [{ queryKey: SECRETS_LIST_KEY, queryFn: secretsAPI.getSecrets }],
    Models: () => [{ queryKey: byokQueryKey, queryFn: byokAPI.list }],
    Billing: () => {
        const spend = recentSpendParams()
        return [
            { queryKey: billingQueryKeys.overview, queryFn: billingAPI.getOverview },
            { queryKey: billingQueryKeys.freeCredits, queryFn: billingAPI.getFreeCreditRequest },
            { queryKey: billingQueryKeys.referral, queryFn: billingAPI.getReferral },
            { queryKey: billingQueryKeys.limits, queryFn: billingAPI.getLimits },
            {
                queryKey: billingQueryKeys.history(spend),
                queryFn: () => billingAPI.getCreditsHistory(spend),
            },
            {
                queryKey: [...billingQueryKeys.transactions, FIRST_PAGE],
                queryFn: () => billingAPI.listTransactions(FIRST_PAGE),
            },
        ]
    },
    Usage: () => {
        const usage = usageParams({ ...FIRST_PAGE, periodStart: startOfDays(SPEND_DAYS) })
        return [
            {
                queryKey: billingQueryKeys.history(usage),
                queryFn: () => billingAPI.getCreditsHistory(usage),
            },
        ]
    },
    Members: () =>
        isTeamsEnabled() ? [{ queryKey: TEAM_QUERY_KEY, queryFn: teamAPI.getTeam }] : [],
}

/** reads one settings page before it opens (the pointer is on its name) */
export const prefetchSettingsTab = (queryClient: QueryClient, tab: ProfileTab): void => {
    for (const read of TAB_READS[tab]?.() ?? []) {
        void queryClient.prefetchQuery({ ...read, staleTime: FRESH_MS })
    }
}

/** reads every settings page when Settings opens, so a click shows the finished page */
export const prefetchSettings = (queryClient: QueryClient): void => {
    for (const tab of Object.keys(TAB_READS) as ProfileTab[]) prefetchSettingsTab(queryClient, tab)
}
