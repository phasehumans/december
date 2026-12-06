import React from 'react'

import type { ChangesFocus } from '@/features/preview/components/ChangesWorkspace'

import { useWorkspaceCounts } from '@/features/preview/hooks/useWorkspaceCounts'
import {
    clearWorkspaceTabRequest,
    onWorkspaceTabRequest,
    peekWorkspaceChangesPath,
    peekWorkspaceTabRequest,
} from '@/features/preview/lib/workspaceTabRequest'
import { readIsPhone } from '@/shared/lib/useIsPhone'

/** PH1-B: every view is a tab; the pull request one shows only while there is one */
export type MobileWorkspaceTab = 'chat' | 'changes' | 'desktop' | 'shell' | 'pull_requests'

const MOBILE_TAB_ORDER: MobileWorkspaceTab[] = [
    'chat',
    'changes',
    'desktop',
    'shell',
    'pull_requests',
]

export interface MobileWorkspaceTabEntry {
    id: MobileWorkspaceTab
    /** the quiet count after the label (Changes "2"), or null */
    count: string | null
}

/**
 * The phone tabs of a session: Chat, Changes, Computer, Terminal and the pull request. On a phone they take the Changes
 * requests of the chat (a file row, Review); the desktop workspace takes the rest.
 */
export const useMobileWorkspaceTabs = () => {
    const [activeTab, setActiveTab] = React.useState<MobileWorkspaceTab>('chat')
    // the file a chat row asked to see in Changes
    const [changesFocus, setChangesFocus] = React.useState<ChangesFocus | null>(null)
    const focusIdRef = React.useRef(0)
    const counts = useWorkspaceCounts()

    React.useEffect(() => {
        const applyRequest = () => {
            const requested = peekWorkspaceTabRequest()
            if (requested !== 'changes' || !readIsPhone()) return
            const path = peekWorkspaceChangesPath()
            focusIdRef.current += 1
            // no path ("Review"): the tab opens where it is, with no old file request
            setChangesFocus(path ? { path, id: focusIdRef.current } : null)
            clearWorkspaceTabRequest()
            setActiveTab('changes')
        }
        applyRequest()
        return onWorkspaceTabRequest(applyRequest)
    }, [])

    // once shown, the request is dropped, so a later visit to Changes does not jump back
    const onChangesFocusApplied = React.useCallback((id: number) => {
        setChangesFocus((prev) => (prev?.id === id ? null : prev))
    }, [])

    const tabs: MobileWorkspaceTabEntry[] = MOBILE_TAB_ORDER.map((id) => ({
        id,
        count: id === 'changes' && counts.changes > 0 ? String(counts.changes) : null,
    }))

    return { activeTab, setActiveTab, changesFocus, onChangesFocusApplied, tabs }
}
