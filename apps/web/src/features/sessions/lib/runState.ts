/**
 * The one rule for "is December working on this session" (R1). Every list, dot, count, menu
 * and dialog of the web app reads a session's run state through these helpers, so a
 * session shows the same state in every place.
 *
 * - working: the run was taken (PROVISIONING, the server writes it as soon as it takes the
 *   prompt) or is running (RUNNING)
 * - needs answer wins over working: a session that waits on a question shows "Needs answer"
 * - computer: the agent does not work, and the computer of the session is on (or starts).
 *   the Running filter lists it too; the dots of the sidebar and the phone menu do not
 */

export type RunState = 'needs-answer' | 'running' | 'starting' | 'computer' | null

interface RunFields {
    vmStatus?: string | null
    needsAnswer?: boolean | null
    sandboxStatus?: string | null
}

const WORKING_VM_STATUSES = new Set(['PROVISIONING', 'RUNNING'])
const COMPUTER_ON_STATUSES = new Set(['STARTING', 'RUNNING'])

export const isSessionWorking = (session: RunFields | null | undefined): boolean =>
    Boolean(session?.vmStatus && WORKING_VM_STATUSES.has(session.vmStatus))

/** the agent works, or only the computer is on: what the Running filter lists and stops */
export const isSessionOn = (session: RunFields | null | undefined): boolean =>
    isSessionWorking(session) ||
    Boolean(session?.sandboxStatus && COMPUTER_ON_STATUSES.has(session.sandboxStatus))

export const sessionRunState = (session: RunFields | null | undefined): RunState => {
    if (!session) return null
    if (session.needsAnswer) return 'needs-answer'
    if (session.vmStatus === 'RUNNING') return 'running'
    if (session.vmStatus === 'PROVISIONING') return 'starting'
    if (isSessionOn(session)) return 'computer'
    return null
}
