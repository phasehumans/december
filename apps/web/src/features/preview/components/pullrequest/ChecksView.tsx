import { ExternalLink } from 'lucide-react'
import React from 'react'

import { FailMark, FixButton, MutedMark, OkMark, RunningMark, cardClass } from './PullRequestParts'

import type { PrCheck } from '@/features/pullrequests/types'

import {
    buildFixPrompt,
    checkOutcome,
    formatDuration,
} from '@/features/preview/lib/pullRequestReview'
import { webLinkOrNull } from '@/features/pullrequests/lib/pullRequests'
import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
import { cn } from '@/shared/lib/utils'

const MARKS = {
    failed: <FailMark />,
    running: <RunningMark />,
    passed: <OkMark />,
    skipped: <MutedMark />,
} as const

/** a failed run with something to show under its row */
const hasLog = (check: PrCheck): boolean =>
    Boolean(check.summary?.trim()) || check.annotations.length > 0

/** the output of a failed run as log lines: the summary, then its annotations */
const CheckLog: React.FC<{ check: PrCheck; isLast: boolean }> = ({ check, isLast }) => {
    const summary = check.summary?.trim()
    if (!hasLog(check)) return null
    return (
        <div
            data-testid="check-log"
            className={cn(
                'overflow-x-auto bg-[#1F1F1F] py-2 pl-9 pr-3 font-mono text-[12px] leading-[1.7] text-[#C4C3C2] whitespace-pre chat-scrollbar',
                !isLast && 'border-b border-[#262626]'
            )}
        >
            {summary && <div>{summary}</div>}
            {check.annotations.map((note, index) => (
                <div key={index} className={cn(note.level === 'failure' && 'text-[#F87171]')}>
                    {note.line === null ? note.path : `${note.path}:${note.line}`} {note.message}
                </div>
            ))}
        </div>
    )
}

/**
 * Checks (M3): failed first, then running, then the rest (the server's order). A failed run
 * shows its output lines and Fix with December; every run links to its page.
 */
export const ChecksView: React.FC<{
    checks: PrCheck[]
    number: number
    headRef: string
    onSendToChat?: (text: string) => Promise<boolean>
}> = ({ checks, number, headRef, onSendToChat }) => {
    if (checks.length === 0) {
        return <div className="py-6 text-center text-[13px] text-[#8E8D8C]">No checks</div>
    }
    return (
        <div data-testid="pr-checks" className={cn(cardClass, 'overflow-hidden')}>
            {checks.map((check, index) => {
                const outcome = checkOutcome(check)
                // review R12: the card has its own line under the last row
                const isLast = index === checks.length - 1
                const duration = formatDuration(check.startedAt, check.completedAt)
                const link = webLinkOrNull(check.detailsUrl)
                return (
                    <React.Fragment key={check.id}>
                        <div
                            data-testid={`check-${outcome}`}
                            className={cn(
                                'flex items-center gap-2.5 px-3 py-2.5 text-[13px] text-[#D6D5D4]',
                                !(isLast && !(outcome === 'failed' && hasLog(check))) &&
                                    'border-b border-[#262626]'
                            )}
                        >
                            {MARKS[outcome]}
                            <span className="min-w-0 flex-1 truncate">{check.name}</span>
                            {outcome === 'failed' && (
                                <FixButton
                                    onSendToChat={onSendToChat}
                                    buildText={() =>
                                        buildFixPrompt({
                                            number,
                                            headRef,
                                            request: { kind: 'checks', checks: [check] },
                                        })
                                    }
                                />
                            )}
                            <span className="shrink-0 font-mono text-[12px] text-[#8E8D8C]">
                                {outcome === 'running' ? 'Running' : (duration ?? '')}
                            </span>
                            {link && (
                                <a
                                    href={link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={`Open ${check.name} on GitHub`}
                                    className={cn(
                                        iconButtonClass,
                                        'w-6 h-6 shrink-0 text-[#8E8D8C] hover:text-white'
                                    )}
                                >
                                    <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                            )}
                        </div>
                        {outcome === 'failed' && <CheckLog check={check} isLast={isLast} />}
                    </React.Fragment>
                )
            })}
        </div>
    )
}
