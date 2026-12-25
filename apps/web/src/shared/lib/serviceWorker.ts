/** push messages, notification taps and the offline page (apps/web/assets/push-sw.js) */
export const SERVICE_WORKER_URL = '/push-sw.js'

/** the browser asks the server for the worker file itself, never a saved copy */
export const registerServiceWorker = () =>
    navigator.serviceWorker.register(SERVICE_WORKER_URL, { updateViaCache: 'none' })

/**
 * Every visit gets the worker, once the page has loaded. Production only: on localhost it
 * would also answer for other projects that use the same port.
 */
export const startServiceWorker = () => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return
    const register = () => {
        registerServiceWorker().catch((error: unknown) => {
            // the app works without it; push registers it again when it is turned on
            console.warn('[service worker] could not start', error)
        })
    }
    if (document.readyState === 'complete') register()
    else window.addEventListener('load', register, { once: true })
}
