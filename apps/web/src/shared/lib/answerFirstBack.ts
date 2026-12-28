// Android: Chrome's back button skips a page that the app added without a touch, so back from
// a session opened by a notification left the app, although Sessions sits behind it (B4-A). a
// close watcher hears the back button without a touch. after the first tap Chrome no longer
// skips the page, and the watcher goes away. Safari has no close watcher: nothing changes there.

interface CloseWatcherLike {
    onclose: (() => void) | null
    destroy: () => void
}

export const answerFirstBack = () => {
    const Watcher = (window as unknown as { CloseWatcher?: new () => CloseWatcherLike })
        .CloseWatcher
    if (!Watcher || !/Android/.test(navigator.userAgent)) return
    const watcher = new Watcher()
    watcher.onclose = () => window.history.back()
    window.addEventListener('pointerup', () => watcher.destroy(), { once: true, capture: true })
}
