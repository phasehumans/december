import type { WorkspaceTabId } from '@/features/preview/components/WorkspaceHeaderViewTabs'

/**
 * What this browser remembers of the workspace screen (WK3-B): the width of the chat and
 * whether the workspace is hidden, for all sessions, and the last tab of each session.
 */
const LAYOUT_KEY = 'december.workspace.layout'
const TABS_KEY = 'december.workspace.tabs'
/** the tabs of this many sessions are kept; the oldest leave first */
const MAX_SESSIONS = 50

export const CHAT_MIN_WIDTH = 260
/** the widest the chat may be, as a share of the window */
export const CHAT_MAX_SHARE = 0.55

const TAB_IDS: WorkspaceTabId[] = [
    'changes',
    'artifacts',
    'desktop',
    'editor',
    'shell',
    'pull_requests',
]

export interface WorkspaceLayout {
    /** CSS pixels; none: the 45% the screen starts with */
    chatWidth?: number
    isWorkspaceHidden: boolean
}

const readJson = (key: string): unknown => {
    try {
        const raw = window.localStorage.getItem(key)
        return raw ? JSON.parse(raw) : null
    } catch {
        // storage is off or the value is broken: the screen starts as new
        return null
    }
}

const writeJson = (key: string, value: unknown) => {
    try {
        window.localStorage.setItem(key, JSON.stringify(value))
    } catch {
        // storage is off or full: the layout then lasts only while the page is open
    }
}

export const readWorkspaceLayout = (): WorkspaceLayout => {
    const value = readJson(LAYOUT_KEY) as Partial<WorkspaceLayout> | null
    const width = value?.chatWidth
    return {
        ...(typeof width === 'number' && Number.isFinite(width) && width >= CHAT_MIN_WIDTH
            ? { chatWidth: Math.round(width) }
            : {}),
        isWorkspaceHidden: value?.isWorkspaceHidden === true,
    }
}

export const writeWorkspaceLayout = (layout: WorkspaceLayout) => {
    writeJson(LAYOUT_KEY, {
        ...(layout.chatWidth ? { chatWidth: Math.round(layout.chatWidth) } : {}),
        isWorkspaceHidden: layout.isWorkspaceHidden,
    })
}

const readTabs = (): [string, WorkspaceTabId][] => {
    const value = readJson(TABS_KEY)
    if (!Array.isArray(value)) return []
    return value.filter(
        (entry): entry is [string, WorkspaceTabId] =>
            Array.isArray(entry) && typeof entry[0] === 'string' && TAB_IDS.includes(entry[1])
    )
}

// the tab each session was on, for this page. closing the panel unmounts it, so the tab is
// kept here and the panel opens on it again; the browser keeps it for a reload
const sessionTabs = new Map<string, WorkspaceTabId>()

/** the tab a session's workspace opens on: the one it was on, else none */
export const recallSessionTab = (sessionId: string): WorkspaceTabId | null => {
    const known = sessionTabs.get(sessionId)
    if (known) return known
    return readTabs().find(([id]) => id === sessionId)?.[1] ?? null
}

export const rememberSessionTab = (sessionId: string, tab: WorkspaceTabId) => {
    if (sessionTabs.get(sessionId) === tab) return
    sessionTabs.set(sessionId, tab)
    const others = readTabs().filter(([id]) => id !== sessionId)
    writeJson(TABS_KEY, [...others, [sessionId, tab]].slice(-MAX_SESSIONS))
}

/** tests only: forgets the tabs kept for this page */
export const forgetSessionTabs = () => sessionTabs.clear()
