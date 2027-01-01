import { checkBranchPrefix } from '@december/shared/pull-request-settings'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import React from 'react'

import { PAGE_SUBTITLES } from './settingsStyles'
import {
    LoadingControl,
    SettingsInput,
    SettingsLoadError,
    SettingsPage,
    SettingsRow,
    SettingsSection,
} from './SettingsUi'

import { ChoiceGroup, Switch } from '@/features/connections/components/ConnectionsUi'
import { profileAPI, type PullRequestSettings } from '@/features/profile/api/profile'
import { PULL_REQUEST_SETTINGS_KEY } from '@/features/profile/lib/queryKeys'
import { errorText } from '@/shared/lib/apiErrorMessage'

const pick = <T extends string>(...pairs: [T, string][]) =>
    pairs.map(([value, label]) => ({ value, label }))

const OPEN_AS = pick(['draft', 'Draft'], ['ready', 'Ready'])
const AUTHOR = pick(['december', 'December'], ['user', 'You'])
const COMMIT_AUTHOR = pick(['both', 'You and December'], ['december', 'December'])
const REPLIES = pick(['all', 'All'], ['mention', 'Only @trydecember'], ['off', 'Off'])
const REVIEW = pick(['asked', 'When asked'], ['mine', 'My pull requests'], ['all', 'All'])

// the same rule as the server: <prefix><session id> must be a branch name git allows
const PREFIX_MAX_LENGTH = 40
const PREFIX_ERROR = 'Git does not allow this branch name'

// what the controls are drawn with while the saved values load: it gives the grey blocks
// their size, and nobody sees the values (S2)
const WHILE_LOADING: PullRequestSettings = {
    githubCommentsEnabled: true,
    branchPrefix: '',
    prDraft: true,
    prAuthor: 'december',
    commitAuthor: 'both',
    reviewReplies: 'mention',
    fixFailedChecks: true,
    autoReview: 'asked',
}

/**
 * Pull requests (N7-A): the GitHub App switch, how December opens a pull request (#637), and
 * how it answers comments and what it reviews (#568). "Open a pull request" is in the
 * prompt box ("Set as default"); a session is always archived when its pull request merges.
 */
export const ProfilePullRequestSettings: React.FC = () => {
    const queryClient = useQueryClient()

    const settingsQuery = useQuery({
        queryKey: PULL_REQUEST_SETTINGS_KEY,
        queryFn: profileAPI.getPullRequestSettings,
    })

    const save = useMutation({
        mutationFn: (patch: Partial<PullRequestSettings>) =>
            profileAPI.updatePullRequestSettings(patch),
        onMutate: async (patch) => {
            await queryClient.cancelQueries({ queryKey: PULL_REQUEST_SETTINGS_KEY })
            const previous =
                queryClient.getQueryData<PullRequestSettings>(PULL_REQUEST_SETTINGS_KEY)
            if (previous) {
                queryClient.setQueryData(PULL_REQUEST_SETTINGS_KEY, { ...previous, ...patch })
            }
            return { previous }
        },
        onError: (_error, _patch, context) => {
            if (context?.previous) {
                queryClient.setQueryData(PULL_REQUEST_SETTINGS_KEY, context.previous)
            }
        },
        onSuccess: (saved) => {
            queryClient.setQueryData(PULL_REQUEST_SETTINGS_KEY, saved)
        },
        // a failed save rolls back to the values before it, which can hide a newer save
        // that finished first: the saved values come back from the server
        onSettled: (_saved, error) => {
            if (error) void queryClient.invalidateQueries({ queryKey: PULL_REQUEST_SETTINGS_KEY })
        },
    })
    // a save that failed shows its error under the row it came from
    const failedPatch = save.isError ? save.variables : undefined
    const errorFor = (key: keyof PullRequestSettings) =>
        failedPatch && key in failedPatch ? errorText(save.error, 'Could not save') : undefined

    // the branch prefix is typed here and saved when the field is left
    const savedPrefix = settingsQuery.data?.branchPrefix
    const [prefix, setPrefix] = React.useState(savedPrefix ?? '')
    const [prefixError, setPrefixError] = React.useState<string | null>(null)
    React.useEffect(() => {
        if (savedPrefix !== undefined) setPrefix(savedPrefix)
    }, [savedPrefix])

    const isLoading = !settingsQuery.data
    const settings = settingsQuery.data ?? WHILE_LOADING
    if (isLoading && settingsQuery.isError) {
        return (
            <SettingsPage title="Pull requests" subtitle={PAGE_SUBTITLES.pullRequests}>
                <SettingsLoadError
                    title="Could not load the settings"
                    onRetry={() => void settingsQuery.refetch()}
                />
            </SettingsPage>
        )
    }

    const set = (patch: Partial<PullRequestSettings>) => save.mutate(patch)
    // with GitHub comments off, December answers and reviews nothing
    const isPaused = !settings.githubCommentsEnabled

    const commitPrefix = () => {
        const next = prefix.trim()
        if (next === settings.branchPrefix) {
            setPrefixError(null)
            return
        }
        // the text stays, so it can be fixed
        if (
            next.length > PREFIX_MAX_LENGTH ||
            !/^[A-Za-z0-9._/-]*$/.test(next) ||
            !checkBranchPrefix(next).ok
        ) {
            setPrefixError(PREFIX_ERROR)
            return
        }
        setPrefixError(null)
        set({ branchPrefix: next })
    }

    return (
        <SettingsPage title="Pull requests" subtitle={PAGE_SUBTITLES.pullRequests}>
            {/* the page switch: it turns the rest of the page on or off, so it has no heading */}
            <SettingsSection>
                <SettingsRow
                    label="Work from GitHub comments"
                    error={errorFor('githubCommentsEnabled')}
                    hint={isPaused ? 'Replies, reviews and check fixes are paused' : undefined}
                >
                    <LoadingControl isLoading={isLoading} className="rounded-full">
                        <Switch
                            label="Work from GitHub comments"
                            checked={settings.githubCommentsEnabled}
                            onChange={(value) => set({ githubCommentsEnabled: value })}
                        />
                    </LoadingControl>
                </SettingsRow>
            </SettingsSection>

            <SettingsSection title="Opening" description="How December opens a pull request.">
                <SettingsRow
                    label="Branch name starts with"
                    error={prefixError ?? errorFor('branchPrefix')}
                    stackOnPhone
                >
                    <div
                        className="w-full md:w-auto"
                        onBlur={commitPrefix}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') (event.target as HTMLElement).blur()
                        }}
                    >
                        <LoadingControl isLoading={isLoading}>
                            <SettingsInput
                                label="Branch name starts with"
                                value={prefix}
                                onChange={(value) => {
                                    setPrefix(value)
                                    setPrefixError(null)
                                }}
                                mono
                                fillOnPhone
                            />
                        </LoadingControl>
                    </div>
                </SettingsRow>
                {/* phones: every choice sits under its label, full width, and every switch
                    sits on the right of its row: one row layout (R11) */}
                <SettingsRow label="Open as" error={errorFor('prDraft')} stackOnPhone>
                    <LoadingControl isLoading={isLoading} className="w-full md:w-auto">
                        <ChoiceGroup
                            label="Open as"
                            options={OPEN_AS}
                            value={settings.prDraft ? 'draft' : 'ready'}
                            onChange={(value) => set({ prDraft: value === 'draft' })}
                            fill
                        />
                    </LoadingControl>
                </SettingsRow>
                <SettingsRow label="Opened by" error={errorFor('prAuthor')} stackOnPhone>
                    <LoadingControl isLoading={isLoading} className="w-full md:w-auto">
                        <ChoiceGroup
                            label="Opened by"
                            options={AUTHOR}
                            value={settings.prAuthor}
                            onChange={(value) => set({ prAuthor: value })}
                            fill
                        />
                    </LoadingControl>
                </SettingsRow>
                <SettingsRow label="Commits by" error={errorFor('commitAuthor')} stackOnPhone>
                    <LoadingControl isLoading={isLoading} className="w-full md:w-auto">
                        <ChoiceGroup
                            label="Commits by"
                            options={COMMIT_AUTHOR}
                            value={settings.commitAuthor}
                            onChange={(value) => set({ commitAuthor: value })}
                            fill
                        />
                    </LoadingControl>
                </SettingsRow>
            </SettingsSection>

            <SettingsSection
                title="Replies"
                description="How December answers comments and failed checks."
            >
                <SettingsRow
                    label="Answer review comments"
                    error={errorFor('reviewReplies')}
                    stackOnPhone
                >
                    <LoadingControl isLoading={isLoading} className="w-full md:w-auto">
                        <ChoiceGroup
                            label="Answer review comments"
                            options={REPLIES}
                            value={settings.reviewReplies}
                            disabled={isPaused}
                            onChange={(value) => set({ reviewReplies: value })}
                            fill
                        />
                    </LoadingControl>
                </SettingsRow>
                <SettingsRow
                    label="Fix failed checks on December pull requests"
                    error={errorFor('fixFailedChecks')}
                >
                    <LoadingControl isLoading={isLoading} className="rounded-full">
                        <Switch
                            label="Fix failed checks on December pull requests"
                            checked={settings.fixFailedChecks}
                            disabled={isPaused}
                            onChange={(value) => set({ fixFailedChecks: value })}
                        />
                    </LoadingControl>
                </SettingsRow>
            </SettingsSection>

            <SettingsSection title="Review" description="Which pull requests December reviews.">
                <SettingsRow
                    label="Review pull requests"
                    error={errorFor('autoReview')}
                    stackOnPhone
                >
                    <LoadingControl isLoading={isLoading} className="w-full md:w-auto">
                        <ChoiceGroup
                            label="Review pull requests"
                            options={REVIEW}
                            value={settings.autoReview}
                            disabled={isPaused}
                            onChange={(value) => set({ autoReview: value })}
                            fill
                        />
                    </LoadingControl>
                </SettingsRow>
            </SettingsSection>
        </SettingsPage>
    )
}
