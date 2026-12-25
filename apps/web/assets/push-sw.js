// The service worker of the December web app. It shows push messages (#636), opens the right
// session on a tap, and shows a small page when there is no connection. It saves no app files,
// so nobody stays on an old version after a deploy.
// Built to the site root (build.ts) so its scope is the whole app.

/** how long an open December page has to answer the worker (a sleeping page does not) */
const ASK_PAGE_MS = 400

const OFFLINE_PAGE = `<!doctype html>
<html lang="en">
    <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta name="theme-color" content="#141414" />
        <title>December</title>
        <style>
            body {
                margin: 0;
                min-height: 100vh;
                min-height: 100dvh;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                gap: 16px;
                background: #141414;
                color: #ededed;
                font: 500 15px/1.4 system-ui, sans-serif;
            }
            button {
                border: 0;
                border-radius: 8px;
                padding: 8px 14px;
                background: #ededed;
                color: #141414;
                font: 500 13px/1.4 system-ui, sans-serif;
                cursor: pointer;
            }
        </style>
    </head>
    <body>
        <div>You're offline</div>
        <button type="button" onclick="location.reload()">Try again</button>
        <script>
            addEventListener('online', () => location.reload())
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
