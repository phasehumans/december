import { create } from 'zustand'

/** Chrome's own install prompt, kept until the user taps "Install app" */
interface InstallPromptEvent extends Event {
    prompt: () => Promise<unknown>
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

interface InstallState {
    promptEvent: InstallPromptEvent | null
    /** this browser installed December, so a tab of it does not offer that again */
    hasInstalled: boolean
}

const INSTALLED_KEY = 'december:app-installed'

const readHasInstalled = () => {
    try {
        return window.localStorage.getItem(INSTALLED_KEY) === '1'
    } catch {
        // no storage: the row stays, and the steps still work
        return false
    }
}

const useInstallStore = create<InstallState>(() => ({
    promptEvent: null,
    hasInstalled: typeof window !== 'undefined' && readHasInstalled(),
}))

const setHasInstalled = (hasInstalled: boolean) => {
    useInstallStore.setState({ hasInstalled })
    try {
        if (hasInstalled) window.localStorage.setItem(INSTALLED_KEY, '1')
        else window.localStorage.removeItem(INSTALLED_KEY)
    } catch {
        // Intentionally swallowed: without storage it holds until the page closes
    }
}

/** December runs as an installed app, not in a browser tab */
export const isInstalledApp = (): boolean => {
    if (typeof window === 'undefined') return false
    if ((navigator as Navigator & { standalone?: boolean }).standalone) return true
    return (
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches
    )
}

/** an iPhone or iPad: push needs the installed app, and only the user can install it */
export const isIos = (): boolean =>
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    // an iPad says it is a Mac, but a Mac has no touch screen
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

const isAndroid = (): boolean => /Android/.test(navigator.userAgent)

/** Safari 26 moved Share into its ⋯ menu; older ones and Chrome show it on the bar */
export const isShareInMenu = (): boolean => {
    const agent = navigator.userAgent
    if (/CriOS|FxiOS|EdgiOS/.test(agent)) return false
    return Number(agent.match(/Version\/(\d+)/)?.[1] ?? 0) >= 26
}

let isWatching = false

/** call before the app renders: Chrome sends its prompt event once, early */
export const watchInstallPrompt = () => {
    if (isWatching || typeof window === 'undefined') return
    isWatching = true
    window.addEventListener('beforeinstallprompt', (event) => {
        // no banner from the browser: the menu row opens the prompt
        event.preventDefault()
        useInstallStore.setState({ promptEvent: event as InstallPromptEvent })
        // Chrome sends it only while December is not installed, so it was removed
        setHasInstalled(false)
    })
    window.addEventListener('appinstalled', () => {
        useInstallStore.setState({ promptEvent: null })
        setHasInstalled(true)
    })
}

/**
 * How this browser installs December: 'prompt' opens the browser's own prompt. 'steps' is for
 * iPhone and iPad, and for Android while its browser has no prompt ready: the user does it from
 * the browser menu. null: installed, or not possible.
 */
export type InstallWay = 'prompt' | 'steps' | null

export const useInstallWay = (): InstallWay => {
    const hasPrompt = useInstallStore((s) => s.promptEvent !== null)
    const hasInstalled = useInstallStore((s) => s.hasInstalled)
    if (isInstalledApp()) return null
    if (isIos()) return 'steps'
    if (hasPrompt) return 'prompt'
    return isAndroid() && !hasInstalled ? 'steps' : null
}

/** opens the browser's install prompt. it works once for each event */
export const openInstallPrompt = async () => {
    const { promptEvent } = useInstallStore.getState()
    if (!promptEvent) return
    useInstallStore.setState({ promptEvent: null })
    try {
        await promptEvent.prompt()
        // Android can take some seconds to install it: the row goes at once
        if ((await promptEvent.userChoice).outcome === 'accepted') setHasInstalled(true)
    } catch (error) {
        console.warn('[install] the browser did not open its prompt', error)
    }
}
