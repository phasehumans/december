/**
 * TM4 + TM3-B: a localhost:port link or "Open in Computer" in the Terminal opens that port
 * in the Computer tab. The Computer tab may not be in the page yet, so the port waits here
 * until it reads it.
 */
const REQUEST_EVENT = 'december:computer-port'
const MAX_AGE_MS = 20_000

let pending: { port: number; at: number } | null = null

export const requestComputerPort = (port: number) => {
    pending = { port, at: Date.now() }
    window.dispatchEvent(new CustomEvent(REQUEST_EVENT))
}

/** the waiting port, once: a later visit does not jump back to it */
export const takeComputerPortRequest = (): number | null => {
    const request = pending
    pending = null
    if (!request || Date.now() - request.at > MAX_AGE_MS) return null
    return request.port
}

/** calls the handler with each port asked for, the one waiting now first */
export const onComputerPortRequest = (handler: (port: number) => void) => {
    const apply = () => {
        const port = takeComputerPortRequest()
        if (port !== null) handler(port)
    }
    apply()
    window.addEventListener(REQUEST_EVENT, apply)
    return () => window.removeEventListener(REQUEST_EVENT, apply)
}
