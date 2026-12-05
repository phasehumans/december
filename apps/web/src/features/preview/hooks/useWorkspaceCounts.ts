import React from 'react'

import type { Message } from '@/features/chat/types'
import type { ParsedFileDiff } from '@/features/preview/utils/diffParser'

import { useAppStore } from '@/app/store'
import { latestPlan, planProgress } from '@/features/chat/lib/agentPlan'
import { extractSessionFileDiffs, parseUnifiedGitDiff } from '@/features/preview/utils/diffParser'

// the tabs, the phone tabs and the Changes view all read the same diff: one parse per
// change, shared, not one per component and stream chunk
let parsedGitDiff: { gitDiff: string; files: ParsedFileDiff[] } | null = null
let extractedEdits: { messages: Message[]; files: ParsedFileDiff[] } | null = null
let planCount: { messages: Message[]; count: string | null } | null = null

const hasGitDiff = (gitDiff: string | null): gitDiff is string =>
    Boolean(gitDiff && gitDiff.trim().length > 0)

const filesOfGitDiff = (gitDiff: string): ParsedFileDiff[] => {
    if (parsedGitDiff?.gitDiff !== gitDiff) {
        parsedGitDiff = { gitDiff, files: parseUnifiedGitDiff(gitDiff) }
    }
    return parsedGitDiff.files
}

const filesOfMessages = (messages: Message[]): ParsedFileDiff[] => {
    if (extractedEdits?.messages !== messages) {
        extractedEdits = { messages, files: extractSessionFileDiffs(messages) }
    }
    return extractedEdits.files
}

/** "done/total" of the agent's plan, or null when it made none */
const planCountOf = (messages: Message[]): string | null => {
    if (planCount?.messages !== messages) {
        const progress = planProgress(latestPlan(messages))
        planCount = { messages, count: progress ? `${progress.done}/${progress.total}` : null }
    }
    return planCount.count
}

/** the changed files of the session: the sandbox diff when read, else the chat's file edits */
export const useWorkspaceFileDiffs = (): ParsedFileDiff[] => {
    const gitDiff = useAppStore((state) => state.gitDiff)
    // the chat's edits only count while there is no sandbox diff: the stream then does not
    // make the diff read again
    const messages = useAppStore((state) => (hasGitDiff(state.gitDiff) ? null : state.messages))
    return React.useMemo(
        () => (hasGitDiff(gitDiff) ? filesOfGitDiff(gitDiff) : filesOfMessages(messages ?? [])),
        [gitDiff, messages]
    )
}

export interface WorkspaceCounts {
    /** "done/total" of the agent's plan, or null when it made none */
    plan: string | null
    /** the number of changed files */
    changes: number
}

/** the quiet counts on the workspace tabs (Plan and Changes) */
export const useWorkspaceCounts = (): WorkspaceCounts => {
    const plan = useAppStore((state) => planCountOf(state.messages))
    const files = useWorkspaceFileDiffs()
    return { plan, changes: files.length }
}
