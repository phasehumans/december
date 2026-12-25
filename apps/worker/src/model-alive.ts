/** the model says that it works more often than the chat needs to know */
export const MODEL_ALIVE_EVERY_MS = 5_000

interface ModelAliveEvent {
    type: 'ModelAlive'
}

/**
 * A model can think for minutes with nothing to show. It still says that it works, and the
 * chat must not call the provider silent then. Each time the model says so, the chat gets
 * this small event, not more than one in 5 seconds. It is not a step of the run: nothing
 * of it is kept or saved.
 */
export const createModelAlivePulse = (data: {
    send: (event: ModelAliveEvent) => Promise<void> | void
    now?: () => number
}): (() => void) => {
    const { send, now = Date.now } = data
    let lastSentAt = -Infinity
    // the run goes on without the event: the chat only shows its slow state too early
    const failed = (error: unknown) => {
        console.warn('[MODEL ALIVE] could not tell the chat that the model works', error)
    }
    return () => {
        const at = now()
        if (at - lastSentAt < MODEL_ALIVE_EVERY_MS) return
        lastSentAt = at
        try {
            Promise.resolve(send({ type: 'ModelAlive' })).catch(failed)
        } catch (error) {
            failed(error)
        }
    }
}
