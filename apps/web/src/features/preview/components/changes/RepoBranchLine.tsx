import React from 'react'

import { useAppStore } from '@/app/store'
import { repoBranchLineOf, type RepoLineSession } from '@/features/preview/lib/repoLine'

/**
 * R1: one grey line on top of the Changes tab, "acme/web · december/k3f9 → main". The task
 * branch links to GitHub once it is pushed. Nothing when the session has no repo.
 */
export const RepoBranchLine: React.FC<{ session: RepoLineSession | null }> = ({ session }) => {
    const stored = useAppStore((state) => state.pullRequest)
    const line = repoBranchLineOf(session, stored)
    if (!line) return null
    return (
        <div
            data-testid="changes-repo-line"
            className="h-7 shrink-0 flex items-center px-3.5 text-[12px] text-[#8E8D8C] whitespace-nowrap overflow-hidden select-none"
        >
            <span className="truncate text-[#D6D5D4]">{line.repo}</span>
            {(line.taskBranch || line.base) && <span className="whitespace-pre"> · </span>}
            {line.taskBranch &&
                (line.taskBranchUrl ? (
                    <a
                        href={line.taskBranchUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="truncate font-mono hover:text-[#EDEDEF] hover:underline underline-offset-2"
                    >
                        {line.taskBranch}
                    </a>
                ) : (
                    <span className="truncate font-mono">{line.taskBranch}</span>
                ))}
            {line.taskBranch && line.base && <span className="whitespace-pre"> → </span>}
            {line.base && <span className="truncate font-mono">{line.base}</span>}
        </div>
    )
}
