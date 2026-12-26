// The service worker of the December web app. It shows push messages (#636), opens the right
// session on a tap, and shows a small page when there is no connection. It saves no app files,
// so nobody stays on an old version after a deploy.
// Built to the site root (build.ts) so its scope is the whole app.

/** how long an open December page has to answer the worker (a sleeping page does not) */
const ASK_PAGE_MS = 400

/** how long the offline page waits for an answer to one try, and the time between its own tries */
const OFFLINE_TRY_MS = 8000
const OFFLINE_EVERY_MS = 10000
/** the least time the button shows "Trying", so a tap always shows that it did something */
const OFFLINE_TRYING_MS = 1400

// One inline page: it must show with no network. The drawing is the December mark, half
// drawn, in the format of ListArt (ListParts.tsx). The font file comes from the browser's
// file cache, if it is there.
const OFFLINE_PAGE = `<!doctype html>
<html lang="en">
    <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
        <meta name="theme-color" content="#141414" />
        <title>December</title>
        <style>
            @font-face {
                font-family: 'Geist';
                src: url('/assets/fonts/Geist-latin.woff2') format('woff2');
                font-weight: 100 900;
                font-style: normal;
                font-display: swap;
            }
            html {
                height: 100%;
                background: #141414;
            }
            body {
                box-sizing: border-box;
                margin: 0;
                min-height: 100%;
                min-height: 100dvh;
                padding: env(safe-area-inset-top) calc(24px + env(safe-area-inset-right))
                    env(safe-area-inset-bottom) calc(24px + env(safe-area-inset-left));
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                text-align: center;
                background: #141414;
                color: #d6d5c9;
                font-family: 'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                -webkit-font-smoothing: antialiased;
            }
            svg {
                width: 160px;
                height: 140px;
                max-width: 100%;
                margin-bottom: 20px;
                color: #8a8987;
            }
            h1 {
                margin: 0;
                font-size: 17px;
                font-weight: 500;
                line-height: 1.5;
            }
            p {
                margin: 6px 0 0;
                font-size: 13.5px;
                line-height: 1.5;
                color: #7b7a79;
            }
            button {
                margin-top: 16px;
                display: inline-flex;
                align-items: center;
                gap: 7px;
                border: 1px solid #383736;
                border-radius: 8px;
                padding: 4px 12px;
                background: none;
                color: #d6d5c9;
                font: inherit;
                font-size: 12.5px;
                font-weight: 500;
                line-height: 1.5;
                cursor: pointer;
                -webkit-tap-highlight-color: transparent;
            }
            button:hover {
                background: #242323;
            }
            button:disabled {
                cursor: default;
                background: none;
            }
            button i {
                width: 11px;
                height: 11px;
                box-sizing: border-box;
                border-radius: 50%;
                border: 1.5px solid #5a5a5a;
                border-top-color: #d6d5c9;
                animation: spin 0.7s linear infinite;
            }
            @keyframes spin {
                to {
                    transform: rotate(360deg);
                }
            }
        </style>
    </head>
    <body>
        <svg viewBox="0 0 128 112" fill="none" stroke="currentColor" stroke-width="1.92" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <defs>
                <filter id="wobble" x="-8%" y="-8%" width="116%" height="116%">
                    <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="7" result="noise" />
                    <feDisplacementMap in="SourceGraphic" in2="noise" scale="3.4" xChannelSelector="R" yChannelSelector="G" />
                </filter>
            </defs>
            <g filter="url(#wobble)">
                <path d="M64 56L64 25.2M64 35.3L72.7 30.2M64 35.3L55.3 30.2" />
                <path d="M64 56L90.7 40.6M81.9 45.7L90.7 50.7M81.9 45.7L81.9 35.6" />
                <path d="M64 56L37.3 40.6M46.1 45.7L46.1 35.6M46.1 45.7L37.3 50.7" />
                <path d="M64 56L90.7 71.4M81.9 66.4L81.9 76.4M81.9 66.4L90.7 61.3" stroke-dasharray="5 6" />
                <path d="M64 56L64 86.8M64 76.7L55.3 81.8M64 76.7L72.7 81.8" stroke-dasharray="5 6" />
                <path d="M64 56L37.3 71.4M46.1 66.4L37.3 61.3M46.1 66.4L46.1 76.4" stroke-dasharray="5 6" />
            </g>
        </svg>
        <h1>You're offline</h1>
        <p>Your sessions keep running.</p>
        <button type="button" id="retry">Try again</button>
        <script>
            const button = document.getElementById('retry')
            let running = null
            // asks the server for this page. any answer means the connection is back
            const tryNow = () => {
                if (running) return running
                const stop = new AbortController()
                const timer = setTimeout(() => stop.abort(), ${OFFLINE_TRY_MS})
                running = fetch(location.href, {
                    method: 'HEAD',
                    mode: 'no-cors',
                    cache: 'no-store',
                    signal: stop.signal,
                })
                    .then(
                        () => true,
                        () => false
                    )
                    .then((isBack) => {
                        clearTimeout(timer)
                        running = null
                        if (isBack) location.reload()
                        return isBack
                    })
                return running
            }
            button.addEventListener('click', () => {
                if (button.disabled) return
                button.disabled = true
                button.innerHTML = '<i></i>Trying'
                const moment = new Promise((resolve) => setTimeout(resolve, ${OFFLINE_TRYING_MS}))
                Promise.all([tryNow(), moment]).then(([isBack]) => {
                    // back: the page loads again, so the button stays as it is
                    if (isBack) return
                    button.disabled = false
                    button.textContent = 'Try again'
                })
            })
            const tryIfShown = () => {
                if (document.visibilityState === 'visible') tryNow()
            }
            addEventListener('online', tryNow)
            document.addEventListener('visibilitychange', tryIfShown)
            setInterval(tryIfShown, ${OFFLINE_EVERY_MS})
        </script>
    </body>
</html>`

self.addEventListener('install', () => {
    // no files are saved, so a new worker can take over at once
    self.skipWaiting()
})

self.addEventListener('activate', (event) => {
    event.waitUntil(
        (async () => {
            // the page request starts while the worker wakes up, so it adds no wait
            if (self.registration.navigationPreload) {
                await self.registration.navigationPreload.enable()
            }
            await self.clients.claim()
        })()
    )
})

// pages only: files and API calls go to the network as they do without a worker
self.addEventListener('fetch', (event) => {
    if (event.request.mode !== 'navigate') return
    event.respondWith(
        (async () => {
            try {
                const preloaded = await Promise.resolve(event.preloadResponse).catch(() => null)
                return preloaded || (await fetch(event.request))
            } catch (error) {
                console.warn('[december] no connection:', error)
                return new Response(OFFLINE_PAGE, {
                    status: 503,
                    headers: { 'Content-Type': 'text/html; charset=utf-8' },
                })
            }
        })()
    )
})

/** the number on the app icon: sessions that wait for the user. Android shows its own dot */
const showWaiting = async (waiting) => {
    if (typeof waiting !== 'number' || !self.navigator.setAppBadge) return
    try {
        if (waiting > 0) await self.navigator.setAppBadge(waiting)
        else await self.navigator.clearAppBadge()
    } catch (error) {
        // the message still shows without the number
        console.warn('[december] could not set the icon number:', error)
    }
}

// The server sends { title, body, url, tag, waiting }
self.addEventListener('push', (event) => {
    let data
    try {
        data = event.data ? event.data.json() : {}
    } catch (error) {
        // a payload that is not json is shown as plain text
        data = { body: event.data ? event.data.text() : '', error: String(error) }
    }

    event.waitUntil(
        Promise.all([
            self.registration.showNotification(data.title || 'December', {
                body: data.body || '',
                tag: data.tag,
                icon: '/assets/app-icon-192.png',
                badge: '/assets/app-badge-96.png',
                data: { url: data.url || '/' },
            }),
            showWaiting(data.waiting),
        ])
    )
})

/** asks a page if it shows this path, or can move to it (useNotificationClicks answers) */
const askPage = (client, path) =>
    new Promise((resolve) => {
        const channel = new MessageChannel()
        const timer = setTimeout(() => resolve({}), ASK_PAGE_MS)
        channel.port1.onmessage = (event) => {
            clearTimeout(timer)
            resolve(event.data || {})
        }
        client.postMessage({ type: 'december:ask-path', path }, [channel.port2])
    })

/**
 * A tap never takes over a page the user works in. The page that shows the session already
 * comes forward; the installed phone app moves to it with no reload; anything else is a new
 * tab.
 */
const openFromNotification = async (url) => {
    const target = new URL(url, self.location.origin)
    if (target.origin === self.location.origin) {
        const path = target.pathname + target.search
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        const answers = await Promise.all(windows.map((client) => askPage(client, path)))
        const showing = windows.find((_, index) => answers[index].isOpen)
        const movable = windows.find((_, index) => answers[index].canMove)
        const page = showing || movable
        if (page) {
            try {
                if (!showing) page.postMessage({ type: 'december:open-path', path })
                await page.focus()
                return
            } catch (error) {
                // the browser did not bring the page forward: open the session below
                console.warn('[december] could not focus the open page:', error)
            }
        }
    }
    await self.clients.openWindow(target.href)
}

self.addEventListener('notificationclick', (event) => {
    event.notification.close()
    const url = (event.notification.data && event.notification.data.url) || '/'
    event.waitUntil(openFromNotification(url))
})
