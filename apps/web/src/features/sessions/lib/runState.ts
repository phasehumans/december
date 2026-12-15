/**
 * The one rule for "is December working on this session" (R1). Every list, dot, count, menu
 * and dialog of the web app reads a session's run state through these helpers, so a
 * session shows the same state in every place.
 *
 * - working: the run was taken (PROVISIONING, the server writes it as soon as it takes the
 *   prompt) or is running (RUNNING)
 * - needs answer wins over working: a session that waits on a question shows "Needs answer"
 */

export type RunState = 'needs-answer' | 'running' | 'starting' | null

interface RunFields {
    vmStatus?: string | null
    needsAnswer?: boolean | null
}

const WORKING_VM_STATUSES = new Set(['PROVISIONING', 'RUNNING'])

export const isSessionWorking = (session: RunFields | null | undefined): boolean =>
    Boolean(session?.vmStatus && WORKING_VM_STATUSES.has(session.vmStatus))

export const sessionRunState = (session: RunFields | null | undefined): RunState => {
    if (!session) return null
    if (session.needsAnswer) return 'needs-answer'
    if (session.vmStatus === 'RUNNING') return 'running'
    if (session.vmStatus === 'PROVISIONING') return 'starting'
    return null
}
