import { gitStepFailure } from './pr-opening'

import type { AutonomousPrResult, PublishRunEvent } from './listener'

/**
 * Retry push on the "December lost access" card (R6): the server queues `push_work`, and
 * the worker pushes the committed work of the session's sandbox again with a fresh token.
 * The sandbox is opened as it is (a paused one wakes up); its files are never replaced.
 */
export const retrySessionPush = async (data: {
    sessionId: string
    readSession: (
        sessionId: string
    ) => Promise<{ vmId: string | null; prBranch: string | null } | null>
    openSandbox: (data: { sessionId: string; sandboxId: string }) => Promise<any | null>
    push: (data: { sessionId: string; sandbox: any }) => Promise<AutonomousPrResult | null>
    publish: PublishRunEvent
}): Promise<{ status: string }> => {
    const { sessionId, readSession, openSandbox, push, publish } = data
    const session = await readSession(sessionId)
    if (!session) return { status: 'SKIPPED' }
    const sandbox = session.vmId ? await openSandbox({ sessionId, sandboxId: session.vmId }) : null
    if (!sandbox?.commands?.run) {
        // the work was only in a sandbox that is gone: say it, do not fail quietly
        const branch = session.prBranch || 'the task branch'
        const error = `Could not push ${branch}. The computer of this session is gone.`
        await publish(sessionId, {
            ...gitStepFailure({ step: 'push', branch }),
            error,
            message: error,
        })
        return { status: 'NO_SANDBOX' }
    }
    const result = await push({ sessionId, sandbox })
    return { status: result?.state ?? 'NOT_PUSHED' }
}
