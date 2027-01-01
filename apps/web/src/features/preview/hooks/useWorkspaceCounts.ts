import React from 'react'

import type { Message } from '@/features/chat/types'
import type { ParsedFileDiff } from '@/features/preview/utils/diffParser'

import { useAppStore } from '@/app/store'
import { extractSessionFileDiffs, parseUnifiedGitDiff } from '@/features/preview/utils/diffParser'

// the tabs, the phone tabs and the Changes view all read the same diff: one parse per
// change, shared, not one per component and stream chunk
let parsedGitDiff: { gitDiff: string; files: ParsedFileDiff[] } | null = null
let extractedEdits: { messages: Message[]; files: ParsedFileDiff[] } | null = null

/** read from the sandbox. an empty one is true too: everything was undone */
const hasGitDiff = (gitDiff: string | null): gitDiff is string => gitDiff !== null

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
    /** the number of changed files */
    changes: number
}

/** the quiet count on the Changes tab */
export const useWorkspaceCounts = (): WorkspaceCounts => {
    // a number from the selector: the tab bars re-render when the count changes, not on every
    // streamed frame (the parses above are cached, so the selector stays cheap)
    const changes = useAppStore((state) =>
        hasGitDiff(state.gitDiff)
            ? filesOfGitDiff(state.gitDiff).length
            : filesOfMessages(state.messages).length
    )
    return React.useMemo(() => ({ changes }), [changes])
}
