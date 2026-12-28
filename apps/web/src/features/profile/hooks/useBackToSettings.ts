import React from 'react'
import { useLocation } from 'react-router-dom'

import { useAppStore } from '@/app/store'
import { FROM_SETTINGS_SHEET } from '@/features/profile/lib/settingsSheet'

/**
 * phones: "‹ Back" on a settings page. A page opened from the Settings sheet does what the
 * phone's back does: the sheet opens again where it was, and the page is gone (B6-A). A page
 * opened from a link has no sheet behind it, so the sheet opens over the page.
 */
export const useBackToSettings = () => {
    const state = useLocation().state as Record<string, unknown> | null
    const isFromSheet = Boolean(state?.[FROM_SETTINGS_SHEET])
    const openMobileSheet = useAppStore((s) => s.openMobileSheet)
    return React.useCallback(() => {
        if (isFromSheet) window.history.back()
        else openMobileSheet('settings')
    }, [isFromSheet, openMobileSheet])
}
