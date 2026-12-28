import { ArrowUpRight, ChevronRight } from 'lucide-react'
import React from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { useAppStore } from '@/app/store'
import { useAdminPath } from '@/features/profile/hooks/useAdminPath'
import { FROM_SETTINGS_SHEET } from '@/features/profile/lib/settingsSheet'
import { isTeamsEnabled } from '@/features/profile/lib/teams'
import { SheetRow, useBottomSheet } from '@/shared/components/ui/BottomSheet'
import { getWebUrl } from '@/shared/config/env'

// phones only: the Settings level of the menu sheet (A1). a row closes the sheet and opens
// that settings page. desktop keeps its settings sidebar.

const SETTINGS_ROWS: { slug: string; label: string }[] = [
    { slug: 'account', label: 'Account' },
    { slug: 'connections', label: 'Connections' },
    { slug: 'repositories', label: 'Repositories' },
    { slug: 'pull-requests', label: 'Pull requests' },
    { slug: 'sandbox', label: 'Computer' },
    { slug: 'secrets', label: 'Secrets' },
    { slug: 'models', label: 'API keys' },
    { slug: 'billing', label: 'Billing' },
    { slug: 'usage', label: 'Usage' },
    // off today (see lib/teams.ts)
    ...(isTeamsEnabled() ? [{ slug: 'members', label: 'Members' }] : []),
]

// the same outside links as the desktop settings sidebar, in the same order
const EXTERNAL_ROWS = [
    { label: 'Privacy policy', path: '/privacy' },
    { label: 'Terms of service', path: '/terms' },
]

const trailingIconClass = 'w-4 h-4 text-[#7B7A79] shrink-0'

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
                    label={row.label}
                    active={path.startsWith(`/settings/${row.slug}`)}
                    trailing={<ChevronRight className={trailingIconClass} strokeWidth={1.75} />}
                    onClick={() => openPage(row.slug)}
                />
            ))}

            {EXTERNAL_ROWS.map((row) => (
                <SheetRow
                    key={row.path}
                    label={row.label}
                    trailing={<ArrowUpRight className={trailingIconClass} strokeWidth={1.75} />}
                    onClick={() =>
                        window.open(`${getWebUrl()}${row.path}`, '_blank', 'noopener,noreferrer')
                    }
                />
            ))}
            <SheetRow
                label="Send feedback"
                onClick={() => closeThen(isAuthenticated ? onSendFeedback : onOpenAuth)}
            />
            {adminPath && (
                <SheetRow
                    label="Admin panel"
                    trailing={<ChevronRight className={trailingIconClass} strokeWidth={1.75} />}
                    // U2: the panel is its own tool, so it opens in a new tab
                    onClick={() =>
                        closeThen(() => window.open(adminPath, '_blank', 'noopener,noreferrer'))
                    }
                />
            )}
        </div>
    )
}
