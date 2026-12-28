import React from 'react'

// the phone back button (and the back swipe) closes the popup on top instead of leaving
// the page. used by bottom sheets, modals, the search modal and the Super Crew card.
//
// - an open popup adds one history entry per level, with the same url. a level gets its entry
//   on the tap that opens it. back only takes entries away, it never adds one: Chrome's back
//   button skips an entry that was followed by one added without a tap, and the next back
//   press would then leave the app with the popup still open
// - popups can stack: only the one on top answers a back press
// - when a popup closes, or goes up a level, on its own it removes its entries again, but only
//   while they are still on top. if a page was opened meanwhile (close, then navigate) the
//   entries stay, so the navigation is never undone
// - a popup that opens in the same moment as another one closes takes over its entry
// - closeThen(fn) closes the popup and runs fn after its entries are gone, for rows that
//   navigate

interface BackToCloseOptions {
    isOpen: boolean
    onClose: () => void
    /** goes up one level. return true when it did. needs depth */
    onBack?: () => boolean
    /** how many levels are open now, the first one included */
    depth?: number
    /**
     * the names of the open levels, kept in the history entries. a page opened on top of the
     * popup leaves the entries there: back lands on one, and readLandedLevels gives the names,
     * so the popup can open again where it was
     */
    levels?: string[]
}

const STATE_KEY = 'decemberOverlay'

interface PopupEntry {
    [STATE_KEY]?: number
    level?: number
    levels?: string[]
}

const entryFor = (id: number, level: number, levels?: string[]): PopupEntry => ({
    [STATE_KEY]: id,
    level,
    levels: levels?.slice(0, level),
})

const topEntry = () => window.history.state as PopupEntry | null

// when a popup removes its own entry, that pop can arrive after the popup is gone (or, in
// strict mode, on the remount), so one app-wide listener, installed before any popup
// listener, marks those pops and popups ignore them
let pendingSelfPops = 0
let lastPopWasSelf = false
let selfPopListenerInstalled = false
const installSelfPopListener = () => {
    if (selfPopListenerInstalled) return
    selfPopListenerInstalled = true
    window.addEventListener('popstate', () => {
        lastPopWasSelf = pendingSelfPops > 0
        if (lastPopWasSelf) pendingSelfPops -= 1
    })
}

/** open popups, last opened on top */
const openStack: number[] = []
let nextId = 1

const isOwnEntryOnTop = (id: number) => topEntry()?.[STATE_KEY] === id

/** true while a sheet, modal or other popup that uses this hook is open */
export const isAnyPopupOpen = () => openStack.length > 0

/** the levels of the popup whose entry back landed on, or null */
export const readLandedLevels = (): string[] | null => topEntry()?.levels ?? null

// entries to take away. they wait until the render is done, so a popup that opens in the same
// render can take the entry over: a back step that is on its way would remove the new entry
let removals: { id: number; steps: number }[] = []
const flushRemovals = () => {
    const steps = removals
        .filter((removal) => isOwnEntryOnTop(removal.id))
        .reduce((sum, removal) => sum + removal.steps, 0)
    removals = []
    if (steps === 0) return
    pendingSelfPops += 1
    window.history.go(-steps)
}
const removeEntries = (id: number, steps: number) => {
    removals.push({ id, steps })
    if (removals.length === 1) queueMicrotask(flushRemovals)
}

export const useBackToClose = ({
    isOpen,
    onClose,
    onBack,
    depth = 1,
    levels,
}: BackToCloseOptions) => {
    const onCloseRef = React.useRef(onClose)
    const onBackRef = React.useRef(onBack)
    const levelsRef = React.useRef(levels)
    // before the effects below: they read the levels of this render
    React.useEffect(() => {
        onCloseRef.current = onClose
        onBackRef.current = onBack
        levelsRef.current = levels
    }, [onClose, onBack, levels])

    const idRef = React.useRef(0)
    /** how many entries this popup has in the history now */
    const entriesRef = React.useRef(0)
    const afterPopRef = React.useRef<(() => void) | null>(null)

    React.useEffect(() => {
        if (!isOpen || typeof window === 'undefined') return
        installSelfPopListener()
        const landed = topEntry()
        const landedId = landed?.[STATE_KEY]
        const isLanding =
            levelsRef.current !== undefined &&
            landed?.levels !== undefined &&
            landedId !== undefined &&
            !openStack.includes(landedId) &&
            removals.length === 0 &&
            pendingSelfPops === 0
        const id = isLanding ? landedId : nextId
        // a reload starts the ids at 1 again while old entries keep theirs
        nextId = Math.max(nextId, id) + 1
        idRef.current = id
        openStack.push(id)
        if (isLanding) {
            // back landed on an entry of this popup: it opens on that entry and adds nothing
            entriesRef.current = landed?.level ?? 1
        } else {
            const free = removals.findIndex(
                (removal) => removal.steps === 1 && isOwnEntryOnTop(removal.id)
            )
            if (free === -1) {
                window.history.pushState(entryFor(id, 1, levelsRef.current), '')
            } else {
                removals.splice(free, 1)
                window.history.replaceState(entryFor(id, 1, levelsRef.current), '')
            }
            entriesRef.current = 1
        }

        const onPop = () => {
            if (lastPopWasSelf) return
            if (openStack[openStack.length - 1] !== id) return
            // its entries are already gone (the page kept the popup open): this back press is
            // for the page under it
            if (entriesRef.current === 0) return
            entriesRef.current = isOwnEntryOnTop(id) ? (topEntry()?.level ?? 0) : 0
            const after = afterPopRef.current
            if (after) {
                afterPopRef.current = null
                after()
                return
            }
            if (entriesRef.current > 0 && onBackRef.current?.()) return
            onCloseRef.current()
        }

        window.addEventListener('popstate', onPop)
        return () => {
            window.removeEventListener('popstate', onPop)
            const index = openStack.lastIndexOf(id)
            if (index !== -1) openStack.splice(index, 1)
            if (entriesRef.current > 0) removeEntries(id, entriesRef.current)
            entriesRef.current = 0
        }
    }, [isOpen])

    // one entry per level: a level that opens adds its entry, and the header arrow (or
    // anything else that goes up without a back press) takes it away
    React.useEffect(() => {
        if (!isOpen || entriesRef.current === 0) return
        while (entriesRef.current < depth) {
            entriesRef.current += 1
            window.history.pushState(
                entryFor(idRef.current, entriesRef.current, levelsRef.current),
                ''
            )
        }
        if (entriesRef.current > depth) {
            removeEntries(idRef.current, entriesRef.current - depth)
            entriesRef.current = depth
        }
    }, [isOpen, depth])

    const closeThen = React.useCallback((fn: () => void) => {
        if (entriesRef.current > 0 && typeof window !== 'undefined') {
            afterPopRef.current = () => {
                onCloseRef.current()
                fn()
            }
            window.history.go(-entriesRef.current)
            return
        }
        onCloseRef.current()
        fn()
    }, [])

    return { closeThen }
}
