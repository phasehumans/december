import { ONBOARDING_PATH } from '@/features/onboarding/constants'

export type ViewState = 'chat' | 'sessions' | 'pullrequests' | 'supercrew' | 'profile' | 'project'

export type ProfileTab =
    | 'Account'
    | 'Integrations'
    | 'Connections'
    | 'Repositories'
    | 'Billing'
    | 'Analytics'
    | 'Usage'
    | 'Secrets'
    | 'Models'
    | 'PullRequests'
    | 'Sandbox'
    | 'Members'
    | 'Terms'
    | 'Privacy'

const profileTabToSlug: Record<string, string> = {
    Account: 'account',
    Connections: 'connections',
    Integrations: 'connections',
    Repositories: 'repositories',
    Billing: 'billing',
    Analytics: 'usage',
    Usage: 'usage',
    Secrets: 'secrets',
    Models: 'models',
    PullRequests: 'pull-requests',
    Sandbox: 'sandbox',
    Members: 'members',
    Terms: 'terms',
    Privacy: 'privacy',
}

const slugToProfileTab: Record<string, ProfileTab> = {
    ...Object.fromEntries(
        Object.entries(profileTabToSlug).map(([tab, slug]) => [slug, tab as ProfileTab])
    ),
    usage: 'Usage',
    // notifications is a section of Account now, so old links land there
    notifications: 'Account',
    // the Defaults page is removed: the prompt box has every choice it had
    defaults: 'Account',
    analytics: 'Usage',
    connections: 'Connections',
    integrations: 'Connections',
}

export const getProfileTabFromSlug = (slug: string | undefined): ProfileTab =>
    (slug && slugToProfileTab[slug]) || 'Account'

export const getSlugForProfileTab = (tab: string): string => profileTabToSlug[tab] || 'account'

export const toSessionSlug = (name: string): string =>
    name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'untitled'

export const toProjectSlug = toSessionSlug

const simpleViewToPath: Record<string, string> = {
    chat: '/',
    sessions: '/sessions',
    pullrequests: '/pull-requests',
    supercrew: '/super-crew',
}

const simplePathToView: Record<string, ViewState> = Object.fromEntries(
    Object.entries(simpleViewToPath).map(([view, path]) => [path, view as ViewState])
)

export const getPathForView = (
    view: ViewState,
    context?: { projectSlug?: string; profileTab?: string }
): string => {
    if (view === 'project' && context?.projectSlug) {
        return `/sessions/${context.projectSlug}`
    }
    if (view === 'profile') {
        const tabSlug = context?.profileTab ? getSlugForProfileTab(context.profileTab) : ''
        return tabSlug ? `/settings/${tabSlug}` : '/settings'
    }
    return simpleViewToPath[view] ?? '/'
}

export const getViewForPath = (pathname: string): ViewState => {
    // /search routes directly to chat
    if (pathname === '/search' || pathname.startsWith('/search/')) {
        return 'chat'
    }

    // exact simple matches
    const simple = simplePathToView[pathname]
    if (simple) return simple

    // connections is a page of settings. its old urls (/connections, /integrations,
    // /connectors) open settings too, and the connections page redirects them
    if (
        pathname === '/connections' ||
        pathname.startsWith('/connections/') ||
        pathname === '/integrations' ||
        pathname.startsWith('/integrations/') ||
        pathname === '/connectors' ||
        pathname.startsWith('/connectors/')
    )
        return 'profile'

    // /settings or /settings/*, /profile → profile
    if (
        pathname === '/settings' ||
        pathname.startsWith('/settings/') ||
        pathname === '/profile' ||
        pathname.startsWith('/profile/')
    )
        return 'profile'

    // /sessions/*, /session/* or /project/* → project (workspace screen)
    if (
        pathname.startsWith('/sessions/') ||
        pathname.startsWith('/session/') ||
        pathname.startsWith('/project/')
    )
        return 'project'

    return 'chat'
}

/**
 * true for every path the signed-in app draws. Anything else shows "Page not found"
 * instead of home. The admin path is checked in App, since only the admin knows it.
 */
export const isAppPath = (pathname: string): boolean => {
    const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
    if (
        path === '/' ||
        path === '/login' ||
        path === '/signup' ||
        path === ONBOARDING_PATH ||
        path === '/search' ||
        path.startsWith('/search/')
    ) {
        return true
    }
    if (simplePathToView[path]) return true
    return getViewForPath(path) === 'profile' || getViewForPath(path) === 'project'
}

export const isPublicPath = (pathname: string): boolean => {
    return (
        pathname === '/' ||
        pathname === '/login' ||
        pathname === '/signup' ||
        pathname === '/activate' ||
        pathname === '/search' ||
        pathname === '/terms' ||
        pathname === '/privacy' ||
        pathname === '/settings/terms' ||
        pathname === '/settings/privacy' ||
        pathname === '/settings/changelog' ||
        pathname === '/docs' ||
        pathname.startsWith('/docs/') ||
        pathname.startsWith('/github/callback') ||
        pathname.startsWith('/device/activate') ||
        pathname.startsWith('/s/')
    )
}
