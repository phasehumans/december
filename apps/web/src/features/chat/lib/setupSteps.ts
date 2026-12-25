import type { MessageBlock } from '@/features/chat/types'

/**
 * The start of a cloud run as the worker tells it (S3): the computer, the clone, the task
 * branch and the setup commands. The worker writes the labels ("Cloned acme/web on main"); the chat shows them as
 * they are. Live only: nothing saves these steps.
 */

export type SetupStepName = 'computer' | 'clone' | 'branch' | 'install'

export interface SetupStep {
    step: SetupStepName
    state: 'running' | 'done' | 'failed'
    label: string
    ms?: number
}

const STEP_ORDER: SetupStepName[] = ['computer', 'clone', 'branch', 'install']

/** the step from a SetupStep event, or null when the event is not one */
export const setupStepOf = (data: unknown): SetupStep | null => {
    if (!data || typeof data !== 'object') return null
    const { step, state, label, ms } = data as Record<string, unknown>
    if (!STEP_ORDER.includes(step as SetupStepName)) return null
    if (state !== 'running' && state !== 'done' && state !== 'failed') return null
    if (typeof label !== 'string' || !label.trim()) return null
    return {
        step: step as SetupStepName,
        state,
        label: label.trim(),
        ...(typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? { ms } : {}),
    }
}

/** the steps with this one put in: a later event of a step replaces the first */
export const upsertSetupStep = (steps: SetupStep[], next: SetupStep): SetupStep[] => {
    const rest = steps.filter((item) => item.step !== next.step)
    return [...rest, next].sort((a, b) => STEP_ORDER.indexOf(a.step) - STEP_ORDER.indexOf(b.step))
}

/** the label of the step that runs now, or undefined when none does */
export const runningSetupLabel = (steps: SetupStep[] | undefined): string | undefined =>
    steps?.find((item) => item.state === 'running')?.label

/** "4 s": the time of a step, at least 1 s */
export const formatStepMs = (ms: number): string => `${Math.max(1, Math.round(ms / 1000))} s`

const CLONE_REPO = /^(?:Cloning|Cloned)\s+(\S+)/
const TASK_BRANCH = /(?:Making branch|On branch)\s+(\S+)\s*$/

/** "Set up acme/web on december/k3f9", or "Set up computer" for a session with no repo */
export const setupFoldLabel = (steps: SetupStep[]): string => {
    const clone = steps.find((item) => item.step === 'clone')
    const repo = clone?.label.match(CLONE_REPO)?.[1]
    if (!repo) return 'Set up computer'
    const branch = steps.find((item) => item.step === 'branch')?.label.match(TASK_BRANCH)?.[1]
    return branch ? `Set up ${repo} on ${branch}` : `Set up ${repo}`
}

/** December started to write (text or a tool step): the steps fold into one row */
export const setupStepsFolded = (blocks: MessageBlock[] | undefined): boolean =>
    Boolean(
        blocks?.some(
            (block) =>
                (block.type === 'text' && block.content.trim().length > 0) ||
                block.type === 'command' ||
                block.type === 'file_change'
        )
    )
