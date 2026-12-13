import { sandboxAPI } from '@/features/profile/api/sandbox'

/**
 * true while Stop session has something to stop: the agent works, or the sandbox (the
 * Computer) is up. the workspace ⋯ menu reads the same two
 */
export const canStopSession = (session: {
    vmStatus?: string | null
    sandboxStatus?: string | null
}): boolean =>
    ['PROVISIONING', 'RUNNING'].includes(session.vmStatus ?? '') ||
    ['STARTING', 'RUNNING'].includes(session.sandboxStatus ?? '')

/** the worker pauses the sandbox a moment after a stop. lists are read again after this */
export const STOP_REFRESH_MS = 2000

/**
 * Stop session, as the workspace ⋯ menu does it (X1-A): ends the agent run and pauses the
 * sandbox. the next prompt starts both again. resolves to the message to show when a stop
 * failed, or null when every one went through
 */
export const stopSessions = async (sessionIds: string[]): Promise<string | null> => {
    const results = await Promise.allSettled(sessionIds.map((id) => sandboxAPI.stop(id)))
    const failed = results.filter(
        (result): result is PromiseRejectedResult => result.status === 'rejected'
    )
    if (failed.length === 0) return null
    console.error(
        '[stopSessions] could not stop',
        failed.map((result) => result.reason)
    )
    if (sessionIds.length === 1) {
        const reason = failed[0].reason
        return reason instanceof Error ? reason.message : 'Could not stop the session.'
    }
    return `Could not stop ${failed.length} of ${sessionIds.length} sessions.`
}
