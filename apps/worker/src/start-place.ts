/**
 * The start places of a worker (WORKER_CONCURRENCY): the jobs that start at the same time. A
 * job holds its place until it returns. A run that waits for a free computer gives the place
 * back and waits on its own, so the other prompts of this worker start meanwhile.
 */

export interface LeftStartPlace {
    status: 'WAITING'
}

/**
 * Runs the work of a job. When the work calls `leavePlace`, this returns at once and the work
 * goes on; `onLeft` gets its promise, because the queue no longer hears how it ends.
 */
export const runInStartPlace = async <T>(data: {
    work: (leavePlace: () => void) => Promise<T>
    onLeft: (work: Promise<T>) => void
}): Promise<T | LeftStartPlace> => {
    const { work, onLeft } = data
    let leavePlace = () => {}
    const left = new Promise<null>((resolve) => {
        leavePlace = () => resolve(null)
    })
    const running = work(() => leavePlace())
    const result = await Promise.race([running.then((value) => ({ value })), left])
    if (result) return result.value
    onLeft(running)
    return { status: 'WAITING' }
}
