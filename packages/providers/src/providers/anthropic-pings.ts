/**
 * While a model thinks and has nothing to show, Anthropic sends `ping` events, so the other
 * side knows that the request is alive. The SDK drops them. These helpers read them from the
 * bytes of the response, so a long silent thought does not look like a dead connection.
 */

interface PingTap {
    onPing?: () => void
}

/** The tap of each streaming response our fetch returned */
const taps = new WeakMap<Response, PingTap>()

/** fetch that notes the pings of an event stream. The bytes go on unchanged. */
export function pingAwareFetch(input: any, init?: any): Promise<Response> {
    // read when it is called, so a fetch replaced later is used
    return globalThis.fetch(input, init).then((response) => {
        const isStream = response.headers?.get?.('content-type')?.includes('text/event-stream')
        if (!isStream || !response.body) return response
        const tap: PingTap = {}
        const decoder = new TextDecoder()
        const body = response.body.pipeThrough(
            new TransformStream<Uint8Array, Uint8Array>({
                transform(chunk, controller) {
                    if (/^event: ?ping/m.test(decoder.decode(chunk, { stream: true }))) {
                        tap.onPing?.()
                    }
                    controller.enqueue(chunk)
                },
            })
        )
        const tapped = new Response(body, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
        })
        taps.set(tapped, tap)
        return tapped
    })
}

/** Marks a ping between the events of a stream */
export const PING = Symbol('ping')

/** The events of an SDK stream, with a PING where the provider only said that it is alive */
export async function* withPings<T>(
    stream: AsyncIterable<T>,
    response: Response | undefined
): AsyncGenerator<T | typeof PING, void, unknown> {
    const tap = response && taps.get(response)
    if (!tap) {
        yield* stream
        return
    }
    const iterator = stream[Symbol.asyncIterator]()
    let pinged = false
    let wake: (() => void) | undefined
    tap.onPing = () => {
        pinged = true
        wake?.()
    }
    try {
        let next = iterator.next()
        // the error is thrown by the await below; without this a ping first would hide it
        next.catch(() => {
            // Intentionally swallowed: read again in the race
        })
        while (true) {
            const ping = new Promise<typeof PING>((resolve) => {
                wake = () => resolve(PING)
            })
            const result = pinged ? PING : await Promise.race([next, ping])
            if (result === PING) {
                pinged = false
                yield PING
                continue
            }
            if (result.done) return
            yield result.value
            next = iterator.next()
            next.catch(() => {
                // Intentionally swallowed: read again in the race
            })
        }
    } finally {
        tap.onPing = undefined
        // closes the request when the reader stops early, as a for-await loop does
        await iterator.return?.()
    }
}
