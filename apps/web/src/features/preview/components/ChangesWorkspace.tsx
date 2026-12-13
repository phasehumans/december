import { Check, ChevronDown, ChevronRight, Copy, ExternalLink } from 'lucide-react'
import React, { useEffect, useMemo, useRef, useState } from 'react'

import { WorkspaceEmptyState } from './WorkspaceEmptyState'

import type { MessageBlock } from '@/features/chat/types'
import type { ParsedFileDiff, DiffLine } from '@/features/preview/utils/diffParser'

import { useAppStore } from '@/app/store'
import { fileChangeOf, stepFailed } from '@/features/chat/lib/toolSteps'
import { useWorkspaceFileDiffs } from '@/features/preview/hooks/useWorkspaceCounts'
import { requestWorkspaceFile } from '@/features/preview/lib/workspaceTabRequest'
import { bulkyKindOf, findFileDiff } from '@/features/preview/utils/diffParser'
import { sessionAPI } from '@/features/sessions/api/session'
import { listActionButtonClass } from '@/features/sessions/components/ListParts'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

/** a file with more changed lines than this starts closed, with Load diff (C6-A) */
const OPEN_LINES_MAX = 300

// quiet code colours (C4-B): no red or green, so the row tint alone says added or deleted
const TOKEN_RE =
    /(<\/?[A-Za-z0-9_]+|=>|[A-Za-z0-9_$]+(?=\()|'[^']*'|"[^"]*"|`[^`]*`|\b(?:import|from|export|const|let|var|return|function|def|class|type|interface|if|else|switch|case|default|async|await|new|throw|try|catch|for|while)\b|\b(?:true|false|null|undefined)\b|\b\d+\b|[A-Za-z0-9_$]+|\s+|[^\s\w])/g
const KEYWORD_RE =
    /^(import|from|export|const|let|var|return|function|def|class|type|interface|if|else|switch|case|default|async|await|new|throw|try|catch|for|while)$/

const colourOf = (token: string): string | null => {
    if (/^<\/?[A-Za-z0-9_]+$/.test(token)) return 'text-[#87B2F4]'
    if (KEYWORD_RE.test(token) || /^(true|false|null|undefined)$/.test(token)) {
        return 'text-[#C4A7E7]'
    }
    if (/^('[^']*'|"[^"]*"|`[^`]*`|\d+)$/.test(token)) return 'text-[#E8C08A]'
    return null
}

const CodeTokens: React.FC<{ text: string }> = ({ text }) => {
    const tokens = text.match(TOKEN_RE) || [text]
    return (
        <>
            {tokens.map((token, index) => {
                // a name right before "(" is a call
                const next = tokens[index + 1]
                const colour =
                    colourOf(token) ??
                    (next === '(' && /^[A-Za-z_$][\w$]*$/.test(token) ? 'text-[#87B2F4]' : null)
                return colour ? (
                    <span key={index} className={colour}>
                        {token}
                    </span>
                ) : (
                    <React.Fragment key={index}>{token}</React.Fragment>
                )
            })}
        </>
    )
}

/** one line of a diff: old and new line numbers (C5-A), then the code */
const DiffLineRow: React.FC<{ line: DiffLine }> = ({ line }) => {
    if (line.type === 'hunk') {
        // the line range, and the function git names after it (C10-A)
        return (
            <div
                data-testid="diff-hunk"
                className="w-full font-mono text-[11.5px] leading-[1.9] text-[#8E8D8C] bg-[#1F1F1F] pl-[87px] pr-3 whitespace-pre select-text"
            >
                {line.content}
                {line.section && <span className="text-[#B9B8B6]"> {line.section}</span>}
            </div>
        )
    }
    if (line.type === 'note') {
        return (
            <div
                data-testid="diff-note"
                className="w-full font-sans text-[11.5px] leading-[1.9] text-[#8E8D8C] bg-[#1F1F1F] pl-[87px] pr-3 select-none"
            >
                {line.content}
            </div>
        )
    }

    const isAdded = line.type === 'added'
    const isDeleted = line.type === 'deleted'
    return (
        <div
            className={cn(
                'w-full flex items-stretch font-mono text-[12.5px] leading-[1.65] text-[#E6E4E3] select-text',
                isDeleted ? 'bg-[#382222]' : isAdded ? 'bg-[#1D3027]' : 'bg-[#1F1F1F]'
            )}
        >
            <div
                className={cn(
                    'w-[3px] shrink-0',
                    isAdded ? 'bg-[#4ADE80]' : isDeleted ? 'bg-[#F87171]' : 'bg-transparent'
                )}
            />
            <div className="w-[42px] shrink-0 select-none text-right pr-2 text-[#6B7280] text-[12px] py-[1px]">
                {isAdded ? '' : line.oldLine}
            </div>
            <div className="w-[42px] shrink-0 select-none text-right pr-2 text-[#6B7280] text-[12px] py-[1px]">
                {isDeleted ? '' : line.newLine}
            </div>
            <div className="flex-1 px-3 py-[1px] whitespace-pre">
                <CodeTokens text={line.content} />
            </div>
        </div>
    )
}

/** the small grey tag after a file name (C7-A); null for a plain edit */
const tagOf = (file: ParsedFileDiff): string | null => {
    if (file.binary) return 'Binary'
    if (file.renamedFrom) return 'Renamed'
    if (file.action === 'created') return 'New'
    if (file.action === 'deleted') return 'Deleted'
    return bulkyKindOf(file.filePath)
}

/** lockfiles, built files and big diffs start closed (C6-A) */
const startsClosed = (file: ParsedFileDiff): boolean =>
    bulkyKindOf(file.filePath) !== null || file.additions + file.deletions > OPEN_LINES_MAX

/** the white dot of a file changed in the turn December works on now (C11-A) */
const NewEditDot: React.FC = () => (
    <span
        data-testid="new-edit-dot"
        aria-label="Changed in this turn"
        className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#EDEDEF]"
    />
)

/** a Changes request for one file's diff; a new id asks again for the same file */
export interface ChangesFocus {
    path: string
    id: number
}

/** the files the edits of the turn December works on now changed (after the last prompt) */
const turnChangedPaths = (messages: { role: string; blocks?: MessageBlock[] }[]): string[] => {
    const paths: string[] = []
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i]!
        if (message.role === 'user') break
        for (const block of message.blocks ?? []) {
            if (block.type === 'command' && (block.status !== 'success' || stepFailed(block))) {
                continue
            }
            const change = fileChangeOf(block)
            if (change) paths.push(change.path)
        }
    }
    return paths
}

const EMPTY_PATHS = new Set<string>()

/** where "Open in Editor" puts the cursor: the first added line, else the first hunk */
const firstChangedLine = (file: ParsedFileDiff): number | undefined =>
    file.lines.find((line) => line.type === 'added' && line.newLine)?.newLine ??
    file.lines.find((line) => line.newLine)?.newLine

/** grey rows while the sandbox diff is read (C12-A) */
const ChangesSkeleton: React.FC = () => (
    <div
        data-testid="changes-skeleton"
        aria-label="Loading the changes"
        className="flex flex-1 w-full h-full flex-col gap-3 bg-[var(--ws-bg,#191919)] p-4"
    >
        <Skeleton className="h-[12px] w-[38%] rounded-[5px]" />
        <Skeleton className="h-[10px] w-[82%] rounded-[5px]" />
        <Skeleton className="h-[10px] w-[64%] rounded-[5px]" />
        <Skeleton className="mt-3 h-[12px] w-[30%] rounded-[5px]" />
        <Skeleton className="h-[10px] w-[74%] rounded-[5px]" />
    </div>
)

const iconButtonClass =
    'p-1 rounded text-[#8E8D8C] hover:text-white hover:bg-white/10 transition-colors cursor-pointer'

export const ChangesWorkspace: React.FC<{
    focus?: ChangesFocus | null
    /** the request is done (shown on the final diff, or its file is not there): drop it */
    onFocusApplied?: (id: number) => void
}> = ({ focus = null, onFocusApplied }) => {
    const gitDiff = useAppStore((state) => state.gitDiff)
    const activeProjectId = useAppStore((state) => state.activeProjectId)
    const setGitDiff = useAppStore((state) => state.setGitDiff)
    const setGitStatus = useAppStore((state) => state.setGitStatus)
    const isGenerating = useAppStore((state) => state.isGenerating)
    const messages = useAppStore((state) => (state.isGenerating ? state.messages : null))
    const isPhone = useIsPhone()

    // the read of the sandbox diff: loading, done (with or without a diff), or failed
    const [readState, setReadState] = useState<'loading' | 'done' | 'error'>('loading')
    const [readAttempt, setReadAttempt] = useState(0)

    useEffect(() => {
        if (!activeProjectId || gitDiff !== null) return
        let isMounted = true
        setReadState('loading')
        sessionAPI
            .getSessionDiff(activeProjectId)
            .then((res) => {
                if (!isMounted) return
                if (res?.gitDiff) setGitDiff(res.gitDiff)
                if (res?.gitStatus) setGitStatus(res.gitStatus)
                setReadState('done')
            })
            .catch((error: unknown) => {
                // shown as "Could not read the changes" with Try again (D5-A)
                console.warn('[changes] could not read the session diff', error)
                if (isMounted) setReadState('error')
            })
        return () => {
            isMounted = false
        }
    }, [activeProjectId, gitDiff, setGitDiff, setGitStatus, readAttempt])

    const fileDiffs = useWorkspaceFileDiffs()

    // the files the live turn changed get a white dot until it ends
    const turnPaths = useMemo(() => {
        if (!isGenerating || !messages) return EMPTY_PATHS
        const paths = new Set<string>()
        for (const path of turnChangedPaths(messages)) {
            const file = findFileDiff(fileDiffs, path)
            if (file) paths.add(file.filePath)
        }
        return paths
    }, [isGenerating, messages, fileDiffs])

    // a user's open or close wins; until then a file follows startsClosed
    const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({})
    const isExpanded = (file: ParsedFileDiff) => expandedFiles[file.filePath] ?? !startsClosed(file)

    const [copiedFile, setCopiedFile] = useState<string | null>(null)
    const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
    useEffect(
        () => () => {
            if (copiedTimer.current) clearTimeout(copiedTimer.current)
        },
        []
    )
    const fileRefs = useRef<Record<string, HTMLDivElement | null>>({})

    const toggleFile = (file: ParsedFileDiff) => {
        const next = !isExpanded(file)
        setExpandedFiles((prev) => ({ ...prev, [file.filePath]: next }))
    }

    const handleCopy = (diff: string, filePath: string) => {
        void navigator.clipboard
            ?.writeText(diff)
            .then(() => {
                setCopiedFile(filePath)
                if (copiedTimer.current) clearTimeout(copiedTimer.current)
                copiedTimer.current = setTimeout(() => setCopiedFile(null), 2000)
            })
            .catch((error: unknown) => {
                console.warn('[changes] could not copy the diff', error)
            })
    }

    // a file row in the chat asked for this file: open it and scroll to it. the request may come before the diff is read, so it waits for the file to show,
    // and shows it again when the sandbox diff comes and replaces the list
    const withGitDiff = Boolean(gitDiff && gitDiff.trim().length > 0)
    const diffSettled = gitDiff !== null || !activeProjectId || readState !== 'loading'
    const appliedFocusRef = useRef<{ id: number; filePath: string; withGitDiff: boolean } | null>(
        null
    )
    const [scrollToPath, setScrollToPath] = useState<string | null>(null)
    useEffect(() => {
        if (!focus) return
        const file = findFileDiff(fileDiffs, focus.path)
        if (!file) {
            if (diffSettled) onFocusApplied?.(focus.id)
            return
        }
        const applied = appliedFocusRef.current
        if (diffSettled) onFocusApplied?.(focus.id)
        if (
            applied &&
            applied.id === focus.id &&
            applied.filePath === file.filePath &&
            applied.withGitDiff === withGitDiff
        ) {
            return
        }
        appliedFocusRef.current = { id: focus.id, filePath: file.filePath, withGitDiff }
        setExpandedFiles((prev) => ({ ...prev, [file.filePath]: true }))
        setScrollToPath(file.filePath)
    }, [focus, fileDiffs, withGitDiff, diffSettled, onFocusApplied])

    useEffect(() => {
        if (!scrollToPath) return
        const element = fileRefs.current[scrollToPath]
        if (!element) return
        setScrollToPath(null)
        element.scrollIntoView?.({ block: 'start' })
    }, [scrollToPath, fileDiffs])

    const totals = useMemo(
        () =>
            fileDiffs.reduce(
                (sum, file) => ({
                    additions: sum.additions + file.additions,
                    deletions: sum.deletions + file.deletions,
                }),
                { additions: 0, deletions: 0 }
            ),
        [fileDiffs]
    )
    const allExpanded = fileDiffs.every((file) => isExpanded(file))
    const setAllExpanded = (expanded: boolean) => {
        setExpandedFiles(
            Object.fromEntries(fileDiffs.map((file) => [file.filePath, expanded] as const))
        )
    }

    const waitingForDiff = Boolean(activeProjectId) && gitDiff === null
    if (waitingForDiff && readState === 'loading') return <ChangesSkeleton />
    if (waitingForDiff && readState === 'error') {
        return (
            <WorkspaceEmptyState art="loadError" title="Could not read the changes">
                <button
                    type="button"
                    onClick={() => setReadAttempt((value) => value + 1)}
                    className={listActionButtonClass}
                >
                    Try again
                </button>
            </WorkspaceEmptyState>
        )
    }
    if (fileDiffs.length === 0) return <WorkspaceEmptyState art="changes" title="No changes yet" />

    return (
        <div className="relative flex-1 flex flex-col bg-[var(--ws-bg,#191919)] text-[#EDEDED] font-sans w-full h-full min-h-0 overflow-hidden">
            {/* totals of all changed files, one switch for all */}
            <div
                data-testid="changes-totals"
                className="h-9 shrink-0 flex items-center gap-2.5 px-3.5 bg-[var(--ws-bg,#191919)] text-[12px] text-[#8E8D8C] select-none"
            >
                <span className="font-medium text-[#EDEDEF]">
                    {fileDiffs.length} {fileDiffs.length === 1 ? 'file' : 'files'}
                </span>
                <span className="font-mono text-[#4ADE80]">+{totals.additions}</span>
                <span className="font-mono text-[#F87171]">-{totals.deletions}</span>
                <span className="flex-1" />
                <button
                    type="button"
                    onClick={() => setAllExpanded(!allExpanded)}
                    className="text-[#8E8D8C] hover:text-[#EDEDEF] transition-colors cursor-pointer outline-none"
                >
                    {allExpanded ? 'Collapse all' : 'Expand all'}
                </button>
            </div>

            <div className="flex-1 min-h-0 flex flex-row overflow-hidden">
                <div className="flex-1 flex flex-col h-full overflow-y-auto min-h-0 chat-scrollbar bg-[var(--ws-bg,#191919)]">
                    {fileDiffs.map((file) => {
                        const expanded = isExpanded(file)
                        const isCopied = copiedFile === file.filePath
                        const tag = tagOf(file)
                        const hasDirectory = Boolean(file.directory && file.directory !== '.')
                        const changedLines = file.additions + file.deletions
                        const heldBack =
                            !expanded &&
                            expandedFiles[file.filePath] === undefined &&
                            startsClosed(file)
                        return (
                            <div
                                key={file.filePath}
                                data-testid={`diff-file-${file.filePath}`}
                                data-expanded={expanded ? 'true' : 'false'}
                                ref={(el) => {
                                    fileRefs.current[file.filePath] = el
                                }}
                                className="group w-full shrink-0 flex flex-col bg-[var(--ws-bg,#191919)]"
                            >
                                <div
                                    className={cn(
                                        'w-full shrink-0 min-h-[38px] flex items-center gap-3 px-4 py-2.5 select-none bg-[var(--ws-bg,#191919)] border-b border-[#262626]'
                                    )}
                                >
                                    <button
                                        type="button"
                                        onClick={() => toggleFile(file)}
                                        aria-expanded={expanded}
                                        className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                                    >
                                        {expanded ? (
                                            <ChevronDown className="w-4 h-4 text-[#EDEDED] shrink-0" />
                                        ) : (
                                            <ChevronRight className="w-4 h-4 text-[#8E8D8C] shrink-0" />
                                        )}
                                        <span
                                            className={cn(
                                                'flex min-w-0 flex-1',
                                                isPhone ? 'flex-col gap-0.5' : 'items-center gap-3'
                                            )}
                                        >
                                            <span className="flex min-w-0 items-center gap-2">
                                                <span className="text-[13.5px] text-[#EDEDEF] truncate">
                                                    {file.fileName}
                                                </span>
                                                {tag && (
                                                    <span className="shrink-0 rounded-[4px] bg-[#262626] px-1.5 py-[1px] text-[10.5px] font-medium text-[#C4C3C2]">
                                                        {tag}
                                                    </span>
                                                )}
                                                {turnPaths.has(file.filePath) && <NewEditDot />}
                                            </span>
                                            {hasDirectory && (
                                                <span className="text-[13px] text-[#8E8D8C] truncate">
                                                    {file.directory}
                                                </span>
                                            )}
                                        </span>
                                    </button>

                                    <div className="flex items-center gap-3 shrink-0">
                                        {/* on hover: copy the diff, open the file (C8-A) */}
                                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
                                            {file.diff && (
                                                <Tooltip
                                                    content={isCopied ? 'Copied' : 'Copy diff'}
                                                    position="top"
                                                >
                                                    <button
                                                        type="button"
                                                        aria-label={
                                                            isCopied ? 'Copied' : 'Copy diff'
                                                        }
                                                        onClick={() =>
                                                            handleCopy(file.diff, file.filePath)
                                                        }
                                                        className={iconButtonClass}
                                                    >
                                                        {isCopied ? (
                                                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                                                        ) : (
                                                            <Copy className="w-3.5 h-3.5" />
                                                        )}
                                                    </button>
                                                </Tooltip>
                                            )}
                                            {file.action !== 'deleted' && (
                                                <Tooltip content="Open in Editor" position="top">
                                                    <button
                                                        type="button"
                                                        aria-label="Open in Editor"
                                                        onClick={() =>
                                                            requestWorkspaceFile(
                                                                file.filePath,
                                                                firstChangedLine(file)
                                                            )
                                                        }
                                                        className={iconButtonClass}
                                                    >
                                                        <ExternalLink className="w-3.5 h-3.5" />
                                                    </button>
                                                </Tooltip>
                                            )}
                                        </div>
                                        {changedLines > 0 && (
                                            <span className="flex items-center gap-1 font-mono text-[13px] font-medium">
                                                {file.additions > 0 && (
                                                    <span className="text-[#4ADE80]">
                                                        +{file.additions}
                                                    </span>
                                                )}
                                                {file.deletions > 0 && (
                                                    <span className="text-[#F87171]">
                                                        -{file.deletions}
                                                    </span>
                                                )}
                                            </span>
                                        )}
                                    </div>
                                </div>

                                {heldBack && (
                                    <div className="flex items-center gap-1.5 border-b border-[#262626] py-2 pl-11 pr-4 text-[12px] text-[#8E8D8C]">
                                        <span>
                                            {changedLines.toLocaleString()} changed{' '}
                                            {changedLines === 1 ? 'line' : 'lines'}.
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setExpandedFiles((prev) => ({
                                                    ...prev,
                                                    [file.filePath]: true,
                                                }))
                                            }
                                            className="text-[#D6D5D4] hover:text-white cursor-pointer"
                                        >
                                            Load diff
                                        </button>
                                    </div>
                                )}

                                {expanded && (
                                    <div className="w-full shrink-0 flex flex-col bg-[#1F1F1F] border-b border-[#262626]">
                                        {file.lines.length === 0 ? (
                                            <div className="py-2 pl-11 pr-4 text-[12px] text-[#8E8D8C] font-sans">
                                                {file.binary
                                                    ? 'Binary file, not shown.'
                                                    : file.renamedFrom
                                                      ? `Renamed from ${file.renamedFrom}, no changes inside.`
                                                      : 'No lines changed.'}
                                            </div>
                                        ) : (
                                            <div className="overflow-x-auto chat-scrollbar py-0.5 w-full">
                                                <div className="min-w-full w-max flex flex-col">
                                                    {file.lines.map((line, index) => (
                                                        <DiffLineRow key={index} line={line} />
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )
                    })}
                </div>
            </div>
        </div>
    )
}
