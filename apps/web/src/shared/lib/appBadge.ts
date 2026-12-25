type BadgeNavigator = Navigator & {
    setAppBadge?: (count: number) => Promise<void>
    clearAppBadge?: () => Promise<void>
}

export const canShowAppBadge = (): boolean =>
    typeof navigator !== 'undefined' && 'setAppBadge' in navigator

/** the number on the installed app's icon; 0 takes it away */
export const setAppBadge = async (count: number) => {
    const { setAppBadge: set, clearAppBadge: clear } = navigator as BadgeNavigator
    try {
        if (count > 0) await set?.call(navigator, count)
        else await clear?.call(navigator)
    } catch (error) {
        // iPhone refuses it until notifications are allowed
        console.warn('[badge] could not set the icon number', error)
    }
}
