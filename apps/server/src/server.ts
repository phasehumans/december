import { createServer } from 'http'

import app from './app'
import { ensureStorageBucket } from './config/s3'
import { env } from './env'
import { SCREEN_CLOSE, screenProxy } from './modules/screen/screen.proxy'
import { recordServerStart } from './shared/server-starts'
import { initSocket } from './socket'
import './background'

const PORT = env.PORT
const NODE_ENV = env.NODE_ENV

await ensureStorageBucket()

const httpServer = createServer(app)
initSocket(httpServer)
// the screen's websocket (/api/v1/session/:id/screen/ws), next to socket.io
screenProxy.attachScreenProxy(httpServer)

const server = httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`server is listening on PORT ${PORT} in ${NODE_ENV} mode`)
    recordServerStart()
})

const shutdown = (signal: string) => {
    console.log(`Received ${signal}. Gracefully shutting down HTTP server...`)
    // RN7: every screen stream closes with 1001 ("going away") before the http server
    // closes, so the tab opens a new stream at once and never sees a bare 1006. The sockets
    // close in this same step; a second signal finds none left
    screenProxy
        .closeAllScreens({ code: SCREEN_CLOSE.goingAway, reason: 'server stops' })
        .catch((error: unknown) => {
            console.warn('[screen] could not close the screens:', (error as Error)?.message)
        })
    server.close(() => {
        console.log('HTTP server closed.')
        process.exit(0)
    })
    setTimeout(() => {
        console.error('Forced shutdown due to timeout.')
        process.exit(1)
    }, 10000).unref()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
