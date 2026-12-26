import React from 'react'

import { Avatar, cardClass } from './PullRequestParts'

import type { PrCommit } from '@/features/pullrequests/types'

import { actorName } from '@/features/preview/lib/pullRequestReview'
import { RelativeTime } from '@/features/sessions/components/ListParts'

const authorOf = (commit: PrCommit) =>
    commit.author ? actorName(commit.author) : (commit.authorName ?? 'Unknown')

/** Commits (M2): newest first; a row opens that commit's diff in Files changed (C8-A) */
export const CommitsView: React.FC<{
    commits: PrCommit[]
    onOpenCommit: (sha: string) => void
}> = ({ commits, onOpenCommit }) => {
    if (commits.length === 0) {
        return <div className="py-6 text-center text-[13px] text-[#8E8D8C]">No commits</div>
    }
    return (
        <div data-testid="pr-commits" className={cardClass}>
            {commits.map((commit, index) => (
                <button
                    key={commit.sha}
                    type="button"
                    onClick={() => onOpenCommit(commit.sha)}
                    className={
                        'flex w-full items-start gap-2.5 px-3 py-2.5 text-left text-[13px] cursor-pointer hover:bg-white/[0.02] active:bg-white/[0.02]' +
                        (index < commits.length - 1 ? ' border-b border-[#262626]' : '')
                    }
                >
                    <Avatar actor={commit.author} />
                    <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[#EDEDEF]">{commit.message}</span>
                        <span className="text-[12px] text-[#8E8D8C]">
                            {authorOf(commit)} · <RelativeTime iso={commit.date} />
                        </span>
                    </span>
                    <span className="shrink-0 font-mono text-[12px] text-[#6E6D6C]">
                        {commit.sha.slice(0, 7)}
                    </span>
                </button>
            ))}
        </div>
    )
}
