import React from 'react'

import type { ArtifactRequest } from '@/features/preview/components/ArtifactsWorkspace'
import type { ChangesFocus } from '@/features/preview/components/ChangesWorkspace'
import type { EditorRequest } from '@/features/preview/components/EditorWorkspace'

import { useWorkspaceCounts } from '@/features/preview/hooks/useWorkspaceCounts'
import {
    clearWorkspaceTabRequest,
    onWorkspaceTabRequest,
    peekWorkspaceArtifact,
    peekWorkspaceChangesLine,
    peekWorkspaceChangesPath,
    peekWorkspaceFileLine,
    peekWorkspaceFilePath,
    peekWorkspaceTabRequest,
} from '@/features/preview/lib/workspaceTabRequest'
import { readIsPhone } from '@/shared/lib/useIsPhone'

/**
 * PH1-B: every view is a tab. Editor, Terminal and Pull requests are tabs only once added
 * (from "+" or a request); P-A: the screen also shows Pull requests by itself once the
 * session has one
 */
export type MobileWorkspaceTab =
    | 'chat'
    | 'changes'
    | 'artifacts'
    | 'desktop'
    | 'editor'
    | 'shell'
    | 'pull_requests'

/** the tabs "+" adds, in the order they sit after Computer */
export type AddableMobileTab = 'editor' | 'shell' | 'pull_requests'
const ADDABLE_TABS: AddableMobileTab[] = ['editor', 'shell', 'pull_requests']

const FIXED_TABS: MobileWorkspaceTab[] = ['chat', 'changes', 'artifacts', 'desktop']

export interface MobileWorkspaceTabEntry {
    id: MobileWorkspaceTab
    /** the quiet count after the label (Changes "2"), or null */
    count: string | null
}

// the tabs added in a session stay for that session (in this browser tab)
const addedKey = (sessionId: string) => `december:phone-tabs:${sessionId}`

const readAdded = (sessionId?: string | null): AddableMobileTab[] => {
    if (!sessionId) return []
    try {
        const raw = window.sessionStorage.getItem(addedKey(sessionId))
        const list: unknown = raw ? JSON.parse(raw) : []
        return Array.isArray(list) ? ADDABLE_TABS.filter((id) => list.includes(id)) : []
    } catch (error) {
        console.warn('[PhoneTabs] could not read the added tabs', error)
        return []
    }
}

const writeAdded = (sessionId: string | null | undefined, added: AddableMobileTab[]) => {
    if (!sessionId) return
    try {
        window.sessionStorage.setItem(addedKey(sessionId), JSON.stringify(added))
    } catch (error) {
        console.warn('[PhoneTabs] could not save the added tabs', error)
    }
}

/**
 * The phone tabs of a session: Chat, Changes, Artifacts, Computer, then Editor, Terminal and
 * Pull requests once added. "+" adds them; an added tab stays for the session. On a phone they take the chat's requests for Changes, Artifacts, a file (the
 * Editor) and the Terminal; the desktop workspace takes the rest. `artifactCount` is the
 * quiet count after Artifacts.
 */
export const useMobileWorkspaceTabs = (artifactCount = 0, sessionId?: string | null) => {
    const [activeTab, setActiveTab] = React.useState<MobileWorkspaceTab>('chat')
    // the file a chat row asked to see in Changes
    const [changesFocus, setChangesFocus] = React.useState<ChangesFocus | null>(null)
    const focusIdRef = React.useRef(0)
    // the artifact a "Shared" chat row asked to see
    const [artifactRequest, setArtifactRequest] = React.useState<ArtifactRequest | null>(null)
    // the file a chat link or /open asked the Editor for
    const [editorRequest, setEditorRequest] = React.useState<EditorRequest | null>(null)
    const counts = useWorkspaceCounts()

    const [added, setAdded] = React.useState<{
        sessionId: string | null
        tabs: AddableMobileTab[]
    }>(() => ({ sessionId: sessionId ?? null, tabs: readAdded(sessionId) }))
    // another session: its own added tabs
    const addedTabs = added.sessionId === (sessionId ?? null) ? added.tabs : readAdded(sessionId)
    if (added.sessionId !== (sessionId ?? null)) {
        setAdded({ sessionId: sessionId ?? null, tabs: addedTabs })
    }

    const addTab = React.useCallback(
        (id: AddableMobileTab) => {
            setAdded((prev) => {
                const current =
                    prev.sessionId === (sessionId ?? null) ? prev.tabs : readAdded(sessionId)
                if (current.includes(id)) return prev
                const tabs = ADDABLE_TABS.filter((tab) => tab === id || current.includes(tab))
                writeAdded(sessionId, tabs)
                return { sessionId: sessionId ?? null, tabs }
            })
            setActiveTab(id)
        },
        [sessionId]
    )

    const removeTab = React.useCallback(
        (id: AddableMobileTab) => {
            setAdded((prev) => {
                const tabs = prev.tabs.filter((tab) => tab !== id)
                writeAdded(sessionId, tabs)
                return { sessionId: sessionId ?? null, tabs }
            })
            setActiveTab((current) => (current === id ? 'desktop' : current))
        },
        [sessionId]
    )

    React.useEffect(() => {
        const applyRequest = () => {
            const requested = peekWorkspaceTabRequest()
            if (!readIsPhone()) return
            if (requested === 'artifacts') {
                const target = peekWorkspaceArtifact()
                focusIdRef.current += 1
                setArtifactRequest(target ? { ...target, id: focusIdRef.current } : null)
                clearWorkspaceTabRequest()
                setActiveTab('artifacts')
                return
            }
            if (requested === 'file') {
                const path = peekWorkspaceFilePath()
                if (!path) return
                focusIdRef.current += 1
                setEditorRequest({
                    path,
                    line: peekWorkspaceFileLine() ?? undefined,
                    id: focusIdRef.current,
                })
                clearWorkspaceTabRequest()
                addTab('editor')
                return
            }
            if (requested === 'shell') {
                clearWorkspaceTabRequest()
                addTab('shell')
                return
            }
            // a pull request card or link (P-A: the tab is added if it is not there yet)
            if (requested === 'pull_requests') {
                clearWorkspaceTabRequest()
                addTab('pull_requests')
                return
            }
            // a review sent from Changes: back to the chat, where its card is (SN3-A)
            if (requested === 'chat') {
                clearWorkspaceTabRequest()
                setActiveTab('chat')
                return
            }
            // a "Used the computer" row or one of its steps (DT2-B, DT4-A)
            if (requested === 'desktop') {
                clearWorkspaceTabRequest()
                setActiveTab('desktop')
                return
            }
            if (requested !== 'changes') return
            const path = peekWorkspaceChangesPath()
            focusIdRef.current += 1
            // no path ("Review"): the tab opens where it is, with no old file request
            setChangesFocus(
                path
                    ? { path, ...(peekWorkspaceChangesLine() ?? {}), id: focusIdRef.current }
                    : null
            )
            clearWorkspaceTabRequest()
            setActiveTab('changes')
        }
        applyRequest()
        return onWorkspaceTabRequest(applyRequest)
    }, [addTab])

    // once shown, the request is dropped, so a later visit to Changes does not jump back
    const onChangesFocusApplied = React.useCallback((id: number) => {
        setChangesFocus((prev) => (prev?.id === id ? null : prev))
    }, [])

    const onArtifactRequestApplied = React.useCallback((id: number) => {
        setArtifactRequest((prev) => (prev?.id === id ? null : prev))
    }, [])

    const tabs: MobileWorkspaceTabEntry[] = [...FIXED_TABS, ...addedTabs].map((id) => ({
        id,
        count:
            id === 'changes' && counts.changes > 0
                ? String(counts.changes)
                : id === 'artifacts' && artifactCount > 0
                  ? String(artifactCount)
                  : null,
    }))

    return {
        activeTab,
        setActiveTab,
        changesFocus,
        onChangesFocusApplied,
        artifactRequest,
        onArtifactRequestApplied,
        editorRequest,
        /** Editor, Terminal and Pull requests, when added */
        addedTabs,
        /** what "+" offers; empty: no "+" */
        addableTabs: ADDABLE_TABS.filter((id) => !addedTabs.includes(id)),
        addTab,
        removeTab,
        tabs,
    }
}
