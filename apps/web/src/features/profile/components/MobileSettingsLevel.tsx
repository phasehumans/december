import { useQueryClient } from '@tanstack/react-query'
import React from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { SETTINGS_ICONS } from './settingsIcons'

import { useAppStore } from '@/app/store'
import { useAdminPath } from '@/features/profile/hooks/useAdminPath'
import { prefetchSettings } from '@/features/profile/lib/prefetchSettings'
import { FROM_SETTINGS_SHEET } from '@/features/profile/lib/settingsSheet'
import { isTeamsEnabled } from '@/features/profile/lib/teams'
import { SheetRow, useBottomSheet } from '@/shared/components/ui/BottomSheet'
import { LinkArrow } from '@/shared/components/ui/LinkArrow'
import { getWebUrl } from '@/shared/config/env'

// phones only: the Settings level of the menu sheet (A1). a row closes the sheet and opens
// that settings page. desktop keeps its settings sidebar. icons and no arrows, like the first
// level; the links that leave the app keep their arrow (M1-B).

const SETTINGS_ROWS: { slug: string; label: string; icon: React.ReactNode }[] = [
    { slug: 'account', label: 'Account', icon: SETTINGS_ICONS.account },
    { slug: 'connections/plugins', label: 'Connections', icon: SETTINGS_ICONS.connections },
    { slug: 'repositories', label: 'Repositories', icon: SETTINGS_ICONS.repositories },
    { slug: 'pull-requests', label: 'Pull requests', icon: SETTINGS_ICONS.pullRequests },
    { slug: 'sandbox', label: 'Computer', icon: SETTINGS_ICONS.computer },
    { slug: 'secrets', label: 'Secrets', icon: SETTINGS_ICONS.secrets },
    { slug: 'models', label: 'API keys', icon: SETTINGS_ICONS.apiKeys },
    { slug: 'billing', label: 'Billing', icon: SETTINGS_ICONS.billing },
    { slug: 'usage', label: 'Usage', icon: SETTINGS_ICONS.usage },
    // off today (see lib/teams.ts)
    ...(isTeamsEnabled()
        ? [{ slug: 'members', label: 'Members', icon: SETTINGS_ICONS.members }]
        : []),
]

// the same outside links as the desktop settings sidebar, in the same order
const EXTERNAL_ROWS = [
    { label: 'Privacy policy', path: '/privacy', icon: SETTINGS_ICONS.legal },
    { label: 'Terms of service', path: '/terms', icon: SETTINGS_ICONS.legal },
]

interface MobileSettingsLevelProps {
    isAuthenticated: boolean
    onOpenAuth: () => void
    onSendFeedback: () => void
}

export const MobileSettingsLevel: React.FC<MobileSettingsLevelProps> = ({
    isAuthenticated,
    onOpenAuth,
    onSendFeedback,
}) => {
    const { closeThen } = useBottomSheet()
    const navigate = useNavigate()
    const adminPath = useAdminPath(isAuthenticated)
    const path = useLocation().pathname

    // S1: the pages are read when the list opens, so a tap shows the finished page
    const queryClient = useQueryClient()
    React.useEffect(() => {
        if (isAuthenticated) prefetchSettings(queryClient)
    }, [isAuthenticated, queryClient])

    const setIsSheetOpen = useAppStore((s) => s.setIsMobileSidebarOpen)

    // the page opens on top of the sheet's history entries, so back lands on them and the sheet
    // opens again on this list. the page first: a sheet that closes with its entries on top
    // takes them away
    const openPage = (slug: string) => {
        if (!isAuthenticated) return closeThen(onOpenAuth)
        navigate(`/settings/${slug}`, { state: { [FROM_SETTINGS_SHEET]: true } })
        setIsSheetOpen(false)
    }

    return (
        <div className="flex flex-col pb-1">
            {SETTINGS_ROWS.map((row) => (
                <SheetRow
                    key={row.slug}
                    icon={row.icon}
                    label={row.label}
                    active={path.startsWith(`/settings/${row.slug.split('/')[0]}`)}
                    onClick={() => openPage(row.slug)}
                />
            ))}

            {EXTERNAL_ROWS.map((row) => (
                <SheetRow
                    key={row.path}
                    icon={row.icon}
                    label={row.label}
                    trailing={<LinkArrow className="w-4 h-4 text-[#7B7A79]" />}
                    onClick={() =>
                        window.open(`${getWebUrl()}${row.path}`, '_blank', 'noopener,noreferrer')
                    }
                />
            ))}
            <SheetRow
                icon={SETTINGS_ICONS.feedback}
                label="Send feedback"
                onClick={() => closeThen(isAuthenticated ? onSendFeedback : onOpenAuth)}
            />
            {adminPath && (
                <SheetRow
                    icon={SETTINGS_ICONS.admin}
                    label="Admin panel"
                    // U2: the panel is its own tool, so it opens in a new tab
                    onClick={() =>
                        closeThen(() => window.open(adminPath, '_blank', 'noopener,noreferrer'))
                    }
                />
            )}
        </div>
    )
}
