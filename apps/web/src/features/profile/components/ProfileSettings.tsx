import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
    ArrowUpRight,
    BarChart3,
    ChevronLeft,
    CreditCard,
    FileText,
    KeyRound,
    LayoutDashboard,
    Lock,
    MessageSquare,
    Monitor,
    UserCircle,
    Users,
} from 'lucide-react'
import React from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { useAdminPath } from '../hooks/useAdminPath'
import { useProfileSettingsController } from '../hooks/useProfileSettingsController'

import { ProfileBillingSettings } from './ProfileBillingSettings'
import { ProfileDeleteAccountModal } from './ProfileDeleteAccountModal'
import { ProfileFeedbackModal } from './ProfileFeedbackModal'
import { ProfileMembersSettings } from './ProfileMembersSettings'
import { ProfileModelKeysSettings } from './ProfileModelKeysSettings'
import { ProfileNameModal } from './ProfileNameModal'
import { PULL_REQUEST_SETTINGS_KEY, ProfilePullRequestSettings } from './ProfilePullRequestSettings'
import { ProfileRepositoriesSettings } from './ProfileRepositoriesSettings'
import { ProfileSandboxSettings, SANDBOX_SETTINGS_KEY } from './ProfileSandboxSettings'
import { ProfileSecretsSettings } from './ProfileSecretsSettings'
import { ProfileSettingsContent } from './ProfileSettingsContent'
import { ProfileSettingsSkeleton } from './ProfileSettingsSkeleton'
import { ProfileSignOutAllSessionsModal } from './ProfileSignOutAllSessionsModal'
import { ProfileUsageSettings } from './ProfileUsageSettings'

import type { ProfileSettingsProps } from '@/features/profile/types'

import { useAppStore } from '@/app/store'
import { getProfileTabFromSlug, getSlugForProfileTab, type ProfileTab } from '@/app/types'
import { billingAPI } from '@/features/billing/api/billing'
import { billingQueryKeys } from '@/features/billing/hooks/useBillingData'
import { ConnectionsPage } from '@/features/connections/components/ConnectionsPage'
import { CONNECTIONS_BASE_PATH } from '@/features/connections/lib/paths'
import { PanelErrorBoundary } from '@/features/errors/components/PanelErrorBoundary'
import { MobileBackButton, MobileTopBar } from '@/features/navigation/components/MobileTopBar'
import { profileAPI } from '@/features/profile/api/profile'
import { sandboxAPI } from '@/features/profile/api/sandbox'
import { SECRETS_LIST_KEY, secretsAPI } from '@/features/profile/api/secrets'
import { TEAM_QUERY_KEY, teamAPI } from '@/features/profile/api/team'
import { isTeamsEnabled } from '@/features/profile/lib/teams'
import { ApiError } from '@/shared/api/client'
import { ErrorAlert } from '@/shared/components/ui/ErrorAlert'
import { Icons } from '@/shared/components/ui/Icons'
import { getWebUrl } from '@/shared/config/env'
import { isSkeletonPreviewActive } from '@/shared/lib/skeletonPreview'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// the rows of the app sidebar (Sidebar.tsx): 17px icons, 30px rows (L1)
const navIconClass = 'w-[17px] h-[17px]'

// the words of the error, but a failure inside the server (5xx) gives the fallback:
// "Internal server error" is not for a person
const actionErrorMessage = (error: unknown, fallback: string) =>
    error instanceof Error && error.message && !(error instanceof ApiError && error.status >= 500)
        ? error.message
        : fallback

const navItemClass = (active: boolean) =>
    cn(
        'flex items-center gap-2.5 px-2.5 h-[30px] rounded-[9px] text-[13.5px] tracking-tight font-medium text-[#D6D5C9] transition-colors whitespace-nowrap shrink-0 cursor-pointer',
        active ? 'bg-[#1F1F1F]' : 'hover:bg-[#1C1C1C] active:bg-[#1C1C1C]'
    )

interface SettingsNavItem {
    label: string
    to: string
    tabs: ProfileTab[]
    icon: React.ReactNode
}

// the settings list: one flat list, in one order on desktop and phones. a new page joins
// here, and SETTINGS_ROWS in MobileSettingsLevel for phones
/**
 * P5: a settings page's main read starts when the pointer rests on its menu item, so the page
 * opens with its rows (a fresh copy is not read again)
 */
const TAB_PREFETCH: Partial<Record<ProfileTab, (queryClient: QueryClient) => Promise<void>>> = {
    PullRequests: (queryClient) =>
        queryClient.prefetchQuery({
            queryKey: PULL_REQUEST_SETTINGS_KEY,
            queryFn: profileAPI.getPullRequestSettings,
            staleTime: 30_000,
        }),
    Sandbox: (queryClient) =>
        queryClient.prefetchQuery({
            queryKey: SANDBOX_SETTINGS_KEY,
            queryFn: sandboxAPI.getSettings,
            staleTime: 30_000,
        }),
    Secrets: (queryClient) =>
        queryClient.prefetchQuery({
            queryKey: SECRETS_LIST_KEY,
            queryFn: secretsAPI.getSecrets,
            staleTime: 30_000,
        }),
    Members: (queryClient) =>
        queryClient.prefetchQuery({
            queryKey: TEAM_QUERY_KEY,
            queryFn: teamAPI.getTeam,
            staleTime: 30_000,
        }),
    Billing: (queryClient) =>
        queryClient.prefetchQuery({
            queryKey: billingQueryKeys.overview,
            queryFn: billingAPI.getOverview,
            staleTime: 30_000,
        }),
}

const NAV_ITEMS: SettingsNavItem[] = [
    {
        label: 'Account',
        to: `/settings/${getSlugForProfileTab('Account')}`,
        tabs: ['Account'],
        icon: <UserCircle className={navIconClass} strokeWidth={1.5} />,
    },
    {
        label: 'Connections',
        to: CONNECTIONS_BASE_PATH,
        tabs: ['Connections'],
        icon: <Icons.Connections className={navIconClass} strokeWidth={1.5} />,
    },
    {
        label: 'Repositories',
        to: `/settings/${getSlugForProfileTab('Repositories')}`,
        tabs: ['Repositories'],
        icon: <Icons.Github className={navIconClass} />,
    },
    {
        label: 'Pull requests',
        to: `/settings/${getSlugForProfileTab('PullRequests')}`,
        tabs: ['PullRequests'],
        // the same icon as Pull requests in the main sidebar
        icon: <Icons.GitPullRequest className={navIconClass} strokeWidth={1.5} />,
    },
    {
        label: 'Computer',
        to: `/settings/${getSlugForProfileTab('Sandbox')}`,
        tabs: ['Sandbox'],
        icon: <Monitor className={navIconClass} strokeWidth={1.5} />,
    },
    {
        label: 'Secrets',
        to: `/settings/${getSlugForProfileTab('Secrets')}`,
        tabs: ['Secrets'],
        icon: <Lock className={navIconClass} strokeWidth={1.5} />,
    },
    {
        label: 'API keys',
        to: `/settings/${getSlugForProfileTab('Models')}`,
        tabs: ['Models'],
        // the key, the same icon as "Your keys" in the model switch of the prompt box
        icon: <KeyRound className={navIconClass} strokeWidth={1.5} />,
    },
    {
        label: 'Billing',
        to: `/settings/${getSlugForProfileTab('Billing')}`,
        tabs: ['Billing'],
        icon: <CreditCard className={navIconClass} strokeWidth={1.5} />,
    },
    {
        label: 'Usage',
        to: `/settings/${getSlugForProfileTab('Usage')}`,
        tabs: ['Usage', 'Analytics'],
        icon: <BarChart3 className={navIconClass} strokeWidth={1.5} />,
    },
    // off today (see lib/teams.ts): the row shows only when team accounts are on
    ...(isTeamsEnabled()
        ? [
              {
                  label: 'Members',
                  to: `/settings/${getSlugForProfileTab('Members')}`,
                  tabs: ['Members'] as ProfileTab[],
                  icon: <Users className={navIconClass} strokeWidth={1.5} />,
              },
          ]
        : []),
]

const NAV_LINKS = [
    {
        label: 'Privacy policy',
        path: '/privacy',
        icon: <FileText className={navIconClass} strokeWidth={1.5} />,
    },
    {
        label: 'Terms of service',
        path: '/terms',
        icon: <FileText className={navIconClass} strokeWidth={1.5} />,
    },
]

export const ProfileSettings: React.FC<ProfileSettingsProps> = ({ onSignOut, onBack }) => {
    const location = useLocation()
    const navigate = useNavigate()
    const queryClient = useQueryClient()
    const isAuthenticated = useAppStore((s) => s.isAuthenticated)
    const isAuthRestored = useAppStore((s) => s.isAuthRestored)
    const openMobileSheet = useAppStore((s) => s.openMobileSheet)
    const isPhone = useIsPhone()

    const activeTabMatch = location.pathname.match(
        /^\/(?:profile|settings|integrations|connections|connectors)(?:\/([^/]+))?/
    )
    let activeTabSlug = activeTabMatch ? activeTabMatch[1] : undefined
    if (
        !activeTabSlug &&
        (location.pathname.startsWith('/integrations') ||
            location.pathname.startsWith('/connections') ||
            location.pathname.startsWith('/connectors'))
    ) {
        activeTabSlug = 'integrations'
    }

    React.useEffect(() => {
        if (activeTabSlug === 'privacy' || activeTabSlug === 'terms') {
            const landingUrl = getWebUrl()
            window.open(`${landingUrl}/${activeTabSlug}`, '_blank', 'noopener,noreferrer')
            navigate('/settings', { replace: true })
        }
    }, [activeTabSlug, navigate])

    // connections is a page of settings. its old urls open it too, and the page redirects them
    const isConnections =
        /^\/(?:integrations|connections|connectors)(?:\/|$)/.test(location.pathname) ||
        ['connections', 'integrations'].includes(activeTabSlug ?? '')
    const activeTab = isConnections ? 'Connections' : getProfileTabFromSlug(activeTabSlug)
    const isPublicTab = activeTabSlug === 'privacy' || activeTabSlug === 'terms'

    // Members is a page only with teams on: its address opens Account, like a removed page
    React.useEffect(() => {
        if (activeTab === 'Members' && !isTeamsEnabled()) {
            navigate(`/settings/${getSlugForProfileTab('Account')}`, { replace: true })
        }
    }, [activeTab, navigate])

    React.useEffect(() => {
        if (isAuthRestored && !isAuthenticated && !isPublicTab) {
            navigate('/', { replace: true })
        }
    }, [isAuthRestored, isAuthenticated, isPublicTab, navigate])

    const isMobileRoot =
        !activeTabSlug &&
        !location.pathname.startsWith('/integrations') &&
        !location.pathname.startsWith('/connections') &&
        !location.pathname.startsWith('/connectors')

    // phones have no settings list page: the list is a level of the menu sheet (A1)
    React.useEffect(() => {
        if (!isPhone || !isMobileRoot || !isAuthenticated) return
        navigate('/', { replace: true })
        openMobileSheet('settings')
    }, [isPhone, isMobileRoot, isAuthenticated, navigate, openMobileSheet])

    // fallback for hash backward compatibility
    React.useEffect(() => {
        if (typeof window !== 'undefined' && window.location.hash === '#billing') {
            window.history.replaceState(null, '', window.location.pathname)
            navigate(`/settings/${getSlugForProfileTab('Billing')}`, { replace: true })
        }
    }, [navigate])
    const [deleteAccountModalOpen, setDeleteAccountModalOpen] = React.useState(false)
    const [signOutAllSessionsModalOpen, setSignOutAllSessionsModalOpen] = React.useState(false)
    // both sign this browser out when they work; an error stays in the modal
    const deleteAccount = useMutation({
        mutationFn: profileAPI.deleteAccount,
        onSuccess: () => {
            setDeleteAccountModalOpen(false)
            onSignOut()
        },
    })
    const signOutAll = useMutation({
        mutationFn: profileAPI.signoutAll,
        onSuccess: () => {
            setSignOutAllSessionsModalOpen(false)
            onSignOut()
        },
    })
    const [feedbackModalOpen, setFeedbackModalOpen] = React.useState(false)
    // only the admin gets a path: everyone else never sees the link
    const adminPath = useAdminPath()

    const {
        profile,
        isProfileLoading,
        isProfileFetching,
        profileError,
        profileActionError,
        setProfileActionError,
        nameModalOpen,
        tempName,
        setNameModalOpen,
        setTempName,
        updateNameMutation,
        isGithubConnected,
        resolvedName,
        openNameModal,
        handleSaveName,
        handleNotificationChange,
        connectGithub,
    } = useProfileSettingsController()

    const profileErrorMessage =
        profileActionError ??
        (profileError instanceof Error
            ? profileError.message
            : profileError
              ? 'Could not load your profile'
              : null)

    const renderTabContent = () => {
        // these pages load their own data, so they do not wait for the profile here
        if (activeTab === 'PullRequests') return <ProfilePullRequestSettings />
        if (activeTab === 'Sandbox') return <ProfileSandboxSettings />
        if (activeTab === 'Members' && isTeamsEnabled()) {
            return (
                <ProfileMembersSettings
                    ownerName={profile?.name || resolvedName}
                    ownerEmail={profile?.email || ''}
                />
            )
        }

        if (isProfileLoading && !profile) {
            return <ProfileSettingsSkeleton activeTab={activeTab} />
        }

        if (isSkeletonPreviewActive()) {
            switch (activeTab) {
                case 'Repositories':
                    return (
                        <ProfileRepositoriesSettings
                            isGithubConnected={isGithubConnected}
                            onConnectGithub={connectGithub}
                        />
                    )
                case 'Secrets':
                    return <ProfileSecretsSettings />
                case 'Models':
                    return <ProfileModelKeysSettings />
                case 'Billing':
                    return <ProfileBillingSettings profile={profile} />
                case 'Usage':
                case 'Analytics':
                    return <ProfileUsageSettings />
                default:
                    return <ProfileSettingsSkeleton activeTab={activeTab} />
            }
        }

        switch (activeTab) {
            case 'Account':
                return (
                    <ProfileSettingsContent
                        profile={profile}
                        resolvedName={resolvedName}
                        onOpenNameModal={openNameModal}
                        onNotificationChange={handleNotificationChange}
                        onSignOut={onSignOut}
                        onOpenDeleteAccountModal={() => setDeleteAccountModalOpen(true)}
                        onOpenSignOutAllSessionsModal={() => setSignOutAllSessionsModalOpen(true)}
                    />
                )
            case 'Billing':
                return <ProfileBillingSettings profile={profile} />
            case 'Usage':
            case 'Analytics':
                return <ProfileUsageSettings />
            case 'Repositories':
                return (
                    <ProfileRepositoriesSettings
                        isGithubConnected={isGithubConnected}
                        onConnectGithub={connectGithub}
                    />
                )
            case 'Secrets':
                return <ProfileSecretsSettings />
            case 'Models':
                return <ProfileModelKeysSettings />
            default:
                return (
                    <div className="flex flex-col gap-6">
                        <h1 className="text-[20px] font-medium text-[#EDEDED]">{activeTab}</h1>
                    </div>
                )
        }
    }

    if (!isPublicTab && (!isAuthRestored || !isAuthenticated)) {
        return null
    }

    return (
        <>
            <div className="flex w-full h-full bg-[#141414] md:bg-[#100E12] overflow-hidden p-0 md:p-[8px] no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none]">
                <div className="flex flex-col md:flex-row w-full h-full bg-[#141414] rounded-none md:rounded-lg border-0 md:border md:border-[#242323] overflow-hidden no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none]">
                    {/* Desktop sidebar: visible only on md: and up */}
                    <div className="hidden md:flex w-[200px] shrink-0 border-r border-[#242323] flex-col py-4 no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none]">
                        {/* the same paddings as the list under it, so the arrow sits over the
                            icons and the word over the labels */}
                        <div className="px-3 mb-6">
                            <button
                                onClick={onBack}
                                className="flex items-center gap-2.5 text-[#7B7A79] hover:text-[#D6D5D4] hover:bg-[#1C1C1C] active:bg-[#1C1C1C] px-2.5 h-[30px] rounded-[9px] text-[13.5px] tracking-tight font-medium transition-colors cursor-pointer"
                            >
                                <ChevronLeft className={navIconClass} />
                                Back
                            </button>
                        </div>

                        <div className="flex flex-col gap-[1px] px-3 overflow-y-auto no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none]">
                            {NAV_ITEMS.map((item) => (
                                <button
                                    key={item.label}
                                    onClick={() => navigate(item.to)}
                                    onPointerEnter={() => {
                                        for (const tab of item.tabs) {
                                            void TAB_PREFETCH[tab]?.(queryClient)
                                        }
                                    }}
                                    className={navItemClass(item.tabs.includes(activeTab))}
                                >
                                    {item.icon}
                                    {item.label}
                                </button>
                            ))}

                            {/* links: the one gap in the list sets them apart */}
                            <div className="h-3 shrink-0" />
                            {NAV_LINKS.map((link) => (
                                <a
                                    key={link.label}
                                    href={`${getWebUrl()}${link.path}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => {
                                        e.preventDefault()
                                        window.open(
                                            `${getWebUrl()}${link.path}`,
                                            '_blank',
                                            'noopener,noreferrer'
                                        )
                                    }}
                                    className={cn(navItemClass(false), 'justify-between')}
                                >
                                    <span className="flex items-center gap-2.5">
                                        {link.icon}
                                        {link.label}
                                    </span>
                                    <ArrowUpRight
                                        className="w-[14px] h-[14px] text-[#7B7A79]"
                                        strokeWidth={1.5}
                                    />
                                </a>
                            ))}
                            <button
                                onClick={() => setFeedbackModalOpen(true)}
                                className={navItemClass(false)}
                            >
                                <MessageSquare className={navIconClass} strokeWidth={1.5} />
                                Send feedback
                            </button>
                            {adminPath && (
                                <button
                                    // U2: the panel is its own tool, so it opens in a new tab
                                    onClick={() =>
                                        window.open(adminPath, '_blank', 'noopener,noreferrer')
                                    }
                                    className={navItemClass(false)}
                                >
                                    <LayoutDashboard className={navIconClass} strokeWidth={1.5} />
                                    Admin panel
                                </button>
                            )}
                        </div>
                    </div>

                    {activeTab === 'Connections' ? (
                        // the connections page brings its own top bar, tabs and scrolling
                        <div className="flex-1 min-w-0 min-h-0">
                            <PanelErrorBoundary title="This page could not load" mobileTopBar>
                                <ConnectionsPage />
                            </PanelErrorBoundary>
                        </div>
                    ) : (
                        <div className="flex-1 flex flex-col min-h-0 overflow-y-auto no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none]">
                            {/* Mobile top bar: "‹ Settings" opens the Settings level of the menu sheet */}
                            <MobileTopBar
                                left={
                                    <MobileBackButton
                                        label="Back"
                                        onClick={() => openMobileSheet('settings')}
                                    />
                                }
                            />

                            {/* Mobile Content: Active Tab Content directly rendered */}
                            <div
                                className={cn(
                                    'md:hidden flex-col p-4 pb-6 w-full no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none]',
                                    isMobileRoot ? 'hidden' : 'flex'
                                )}
                            >
                                {profileErrorMessage && (
                                    <div className="mb-4">
                                        <ErrorAlert
                                            message={profileErrorMessage}
                                            onClear={() => setProfileActionError(null)}
                                        />
                                    </div>
                                )}
                                <PanelErrorBoundary
                                    title="This page could not load"
                                    resetKey={activeTab}
                                    render={renderTabContent}
                                />
                            </div>

                            {/* Desktop Content Render: always visible on md: and up */}
                            <div className="hidden md:flex flex-1 justify-center px-6 lg:px-16 pt-8 md:pt-16 pb-6 md:pb-8 relative z-10 no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none]">
                                <div className="flex flex-col items-end gap-2 absolute top-8 md:top-16 right-6 lg:right-16">
                                    {profileErrorMessage && (
                                        <ErrorAlert
                                            message={profileErrorMessage}
                                            onClear={() => setProfileActionError(null)}
                                        />
                                    )}
                                </div>
                                <PanelErrorBoundary
                                    title="This page could not load"
                                    resetKey={activeTab}
                                    render={renderTabContent}
                                />
                            </div>
                        </div>
                    )}
                </div>

                <ProfileNameModal
                    isOpen={nameModalOpen}
                    value={tempName}
                    isPending={updateNameMutation.isPending}
                    errorMessage={nameModalOpen ? profileActionError : null}
                    onClose={() => {
                        setNameModalOpen(false)
                        setProfileActionError(null)
                    }}
                    onChange={setTempName}
                    onSave={handleSaveName}
                />

                <ProfileDeleteAccountModal
                    isOpen={deleteAccountModalOpen}
                    isPending={deleteAccount.isPending}
                    errorMessage={
                        deleteAccount.error
                            ? actionErrorMessage(
                                  deleteAccount.error,
                                  'Could not delete the account'
                              )
                            : undefined
                    }
                    onClose={() => {
                        setDeleteAccountModalOpen(false)
                        deleteAccount.reset()
                    }}
                    onConfirm={() => deleteAccount.mutate()}
                />

                <ProfileSignOutAllSessionsModal
                    isOpen={signOutAllSessionsModalOpen}
                    isPending={signOutAll.isPending}
                    errorMessage={
                        signOutAll.error
                            ? actionErrorMessage(signOutAll.error, 'Could not sign out everywhere')
                            : undefined
                    }
                    onClose={() => {
                        setSignOutAllSessionsModalOpen(false)
                        signOutAll.reset()
                    }}
                    onConfirm={() => signOutAll.mutate()}
                />

                <ProfileFeedbackModal
                    isOpen={feedbackModalOpen}
                    onClose={() => setFeedbackModalOpen(false)}
                />
            </div>
        </>
    )
}
