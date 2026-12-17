/** the open files of the Editor as tabs (I3), and what is kept of them per session */

export interface EditorTab {
    path: string
    /** a preview tab: its name is in italics and the next single click takes its place */
    preview: boolean
}

/**
 * opens a path as a tab. a tab that is there is kept (and pinned when asked); a preview
 * takes the place of the preview tab, if any; else the new tab goes after the active one
 */
export const openEditorTab = (data: {
    tabs: EditorTab[]
    path: string
    preview: boolean
    activePath: string | null
}): EditorTab[] => {
    const { tabs, path, preview, activePath } = data
    const at = tabs.findIndex((tab) => tab.path === path)
    if (at !== -1) {
        if (preview || !tabs[at].preview) return tabs
        return tabs.map((tab, index) => (index === at ? { ...tab, preview: false } : tab))
    }
    const next = { path, preview }
    const previewAt = tabs.findIndex((tab) => tab.preview)
    if (preview && previewAt !== -1) {
        return tabs.map((tab, index) => (index === previewAt ? next : tab))
    }
    const activeAt = activePath ? tabs.findIndex((tab) => tab.path === activePath) : -1
    if (activeAt === -1) return [...tabs, next]
    return [...tabs.slice(0, activeAt + 1), next, ...tabs.slice(activeAt + 1)]
}

/** keeps a tab: it is no preview any more */
export const pinEditorTab = (tabs: EditorTab[], path: string): EditorTab[] =>
    tabs.some((tab) => tab.path === path && tab.preview)
        ? tabs.map((tab) => (tab.path === path ? { ...tab, preview: false } : tab))
        : tabs

/** the tab that shows after `path` closes: the one on its right, else on its left */
export const tabAfterClose = (tabs: EditorTab[], path: string): string | null =>
    tabAfterClosing(tabs, path, new Set([path]))

/** the tab that shows after several close: the nearest one to `path` that stays */
export const tabAfterClosing = (
    tabs: EditorTab[],
    path: string,
    closing: Set<string>
): string | null => {
    const at = tabs.findIndex((tab) => tab.path === path)
    if (at === -1) return null
    const after = tabs.slice(at + 1).find((tab) => !closing.has(tab.path))
    const before = tabs
        .slice(0, at)
        .reverse()
        .find((tab) => !closing.has(tab.path))
    return after?.path ?? before?.path ?? null
}

/** a renamed file keeps its tab, at the same place */
export const renameEditorTab = (tabs: EditorTab[], from: string, to: string): EditorTab[] =>
    tabs.map((tab) => (tab.path === from ? { ...tab, path: to } : tab))

/** the tab names: a name that two tabs share gets its folder after it */
export const tabFolderHints = (tabs: EditorTab[]): Map<string, string> => {
    const byName = new Map<string, number>()
    for (const tab of tabs) {
        const name = tab.path.slice(tab.path.lastIndexOf('/') + 1)
        byName.set(name, (byName.get(name) ?? 0) + 1)
    }
    const hints = new Map<string, string>()
    for (const tab of tabs) {
        const cut = tab.path.lastIndexOf('/')
        const name = tab.path.slice(cut + 1)
        if ((byName.get(name) ?? 0) > 1 && cut > 0) hints.set(tab.path, tab.path.slice(0, cut))
    }
    return hints
}

// ---------- kept per session ----------

const tabsKey = (sessionId: string) => `december:editor-tabs:${sessionId}`
const layoutKey = (sessionId: string) => `december:editor-explorer:${sessionId}`
const phoneFilesKey = (sessionId: string) => `december:editor-files:${sessionId}`

export const EXPLORER_MIN_WIDTH = 140
export const EXPLORER_MAX_WIDTH = 360
export const EXPLORER_DEFAULT_WIDTH = 160

export const clampExplorerWidth = (width: number) =>
    Math.round(Math.min(Math.max(width, EXPLORER_MIN_WIDTH), EXPLORER_MAX_WIDTH))

export interface StoredEditorTabs {
    tabs: EditorTab[]
    activePath: string | null
}

/** the open tabs of a session, kept for the browser tab (sessionStorage) */
export const readStoredTabs = (sessionId?: string): StoredEditorTabs => {
    const empty = { tabs: [], activePath: null }
    if (!sessionId) return empty
    try {
        const raw = window.sessionStorage.getItem(tabsKey(sessionId))
        if (!raw) return empty
        const parsed = JSON.parse(raw) as Partial<StoredEditorTabs>
        const tabs = Array.isArray(parsed.tabs)
            ? parsed.tabs
                  .filter((tab): tab is EditorTab => typeof tab?.path === 'string' && !!tab.path)
                  .map((tab) => ({ path: tab.path, preview: Boolean(tab.preview) }))
            : []
        const activePath =
            typeof parsed.activePath === 'string' &&
            tabs.some((tab) => tab.path === parsed.activePath)
                ? parsed.activePath
                : (tabs[0]?.path ?? null)
        return { tabs, activePath }
    } catch (error) {
        console.warn('[Editor] could not read the open tabs', error)
        return empty
    }
}

export const writeStoredTabs = (sessionId: string | undefined, value: StoredEditorTabs) => {
    if (!sessionId) return
    try {
        window.sessionStorage.setItem(tabsKey(sessionId), JSON.stringify(value))
    } catch (error) {
        console.warn('[Editor] could not keep the open tabs', error)
    }
}

/** the desktop sidebar: its width, and whether its icon hid it */
export interface ExplorerLayout {
    width: number
    collapsed: boolean
}

/** a session's sidebar; the "shown" an older version stored is not read */
export const readExplorerLayout = (sessionId?: string): ExplorerLayout => {
    const fallback = { width: EXPLORER_DEFAULT_WIDTH, collapsed: false }
    if (!sessionId) return fallback
    try {
        const raw = window.localStorage.getItem(layoutKey(sessionId))
        if (!raw) return fallback
        const parsed = JSON.parse(raw) as Partial<ExplorerLayout>
        return {
            width:
                typeof parsed.width === 'number'
                    ? clampExplorerWidth(parsed.width)
                    : EXPLORER_DEFAULT_WIDTH,
            collapsed: parsed.collapsed === true,
        }
    } catch (error) {
        console.warn('[Editor] could not read the Explorer setting', error)
        return fallback
    }
}

export const writeExplorerLayout = (sessionId: string | undefined, value: ExplorerLayout) => {
    if (!sessionId) return
    try {
        window.localStorage.setItem(layoutKey(sessionId), JSON.stringify(value))
    } catch (error) {
        console.warn('[Editor] could not save the Explorer setting', error)
    }
}

/** the phone's Files list (I9): hidden until "Files", as before */
export const readPhoneFilesShown = (sessionId?: string) => {
    if (!sessionId) return false
    try {
        return window.localStorage.getItem(phoneFilesKey(sessionId)) === '1'
    } catch (error) {
        console.warn('[Editor] could not read the Files setting', error)
        return false
    }
}

export const writePhoneFilesShown = (sessionId: string | undefined, shown: boolean) => {
    if (!sessionId) return
    try {
        window.localStorage.setItem(phoneFilesKey(sessionId), shown ? '1' : '0')
    } catch (error) {
        console.warn('[Editor] could not save the Files setting', error)
    }
}

// ---------- kept for every session (this browser) ----------

const problemsHeightKey = 'december:editor-problems-height'
const autoSaveKey = 'december:editor-auto-save'

export const PROBLEMS_MIN_HEIGHT = 100
export const PROBLEMS_MAX_HEIGHT = 400
export const PROBLEMS_DEFAULT_HEIGHT = 160

export const clampProblemsHeight = (height: number) =>
    Math.round(Math.min(Math.max(height, PROBLEMS_MIN_HEIGHT), PROBLEMS_MAX_HEIGHT))

/** the Problems panel's height (LY1-B), 100-400 px, 160 at first */
export const readProblemsHeight = () => {
    try {
        const raw = Number(window.localStorage.getItem(problemsHeightKey))
        return raw ? clampProblemsHeight(raw) : PROBLEMS_DEFAULT_HEIGHT
    } catch (error) {
        console.warn('[Editor] could not read the Problems height', error)
        return PROBLEMS_DEFAULT_HEIGHT
    }
}

export const writeProblemsHeight = (height: number) => {
    try {
        window.localStorage.setItem(problemsHeightKey, String(clampProblemsHeight(height)))
    } catch (error) {
        console.warn('[Editor] could not keep the Problems height', error)
    }
}

/** Auto save (FL6-A): off until turned on */
export const readAutoSave = () => {
    try {
        return window.localStorage.getItem(autoSaveKey) === '1'
    } catch (error) {
        console.warn('[Editor] could not read the Auto save setting', error)
        return false
    }
}

export const writeAutoSave = (on: boolean) => {
    try {
        window.localStorage.setItem(autoSaveKey, on ? '1' : '0')
    } catch (error) {
        console.warn('[Editor] could not keep the Auto save setting', error)
    }
}

/** how a tab shows its file: as text, as a picture (FL1) or rendered markdown (FL2) */
export type TabMode = 'text' | 'picture' | 'preview'
