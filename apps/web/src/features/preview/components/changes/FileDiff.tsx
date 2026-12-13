import { ArrowDown, ArrowUp, Plus, UnfoldVertical } from 'lucide-react'
import React from 'react'

import type { ReviewComment } from '@/features/chat/lib/review'
import type { SessionFileContent } from '@/features/preview/api/sessionFiles'
import type { MachineStatus } from '@/features/preview/api/workspace'
import type { ComposingText, ReviewDraft } from '@/features/preview/lib/changesState'
import type { DiffLine, ParsedFileDiff } from '@/features/preview/utils/diffParser'
import type { HiddenGap, SplitRow } from '@/features/preview/utils/diffView'

import { commentPlaceholder, reviewLineLabel } from '@/features/chat/lib/review'
import { sessionFilesAPI } from '@/features/preview/api/sessionFiles'
import { CodeText } from '@/features/preview/components/changes/CodeText'
import { CommentBox, DraftCard } from '@/features/preview/components/changes/CommentBox'
import { diffHash } from '@/features/preview/lib/changesState'
import {
    EXPAND_STEP,
    gapHiddenCount,
    gapLines,
    hiddenGaps,
    toSplitRows,
    withWordMarks,
} from '@/features/preview/utils/diffView'
import { BottomSheet } from '@/shared/components/ui/BottomSheet'
import { cn } from '@/shared/lib/utils'

/**
 * The lines of one changed file (review LA5EHhuK4r44iezhV4JbJT): unified or split (DV1),
 * word marks (DV2), comments on lines (CM1-A: + in the gutter, drag or shift-click for a
 * range), the hidden lines between hunks (VW4), and rows built as they scroll in (DV4).
 * Review 5NgPzDaVfpEkD9d2u9jx98: the + in its own lane (BX3-A), comments at most 640px wide
 * (BX4), the picked lines' marker down the open box (CB2-B), the box's text kept (BX1),
 * the last review's comments dimmed (AF-B), Send now (SN1-B), a line asked for from the
 * chat marked (CH2) and lines added from the phone sheet (PH-B).
 */

export type DiffViewMode = 'unified' | 'split'

/** rows built at first, and how many more come when the end scrolls in */
const ROWS_PER_STEP = 400
const QUOTE_CHARS_MAX = 2000
/** comments stop at this width on wide panes (BX4) */
const COMMENT_MAX = 'max-w-[640px]'
/** how long a line asked for from the chat keeps its mark (CH2) */
const FLASH_MS = 1500
const SEND_FAILED = 'Could not send. Open the chat and try again.'
const LIMIT_REACHED = '50 comments at most in one review.'

/** a line the chat asked for (CH2) */
export interface LineFocus {
    line: number
    side?: 'old' | 'new'
    id: number
}

interface FileDiffProps {
    file: ParsedFileDiff
    sessionId: string | null
    view: DiffViewMode
    isPhone: boolean
    machine: MachineStatus
    drafts: ReviewDraft[]
    /** this file's comments of the last review sent (AF-B) */
    sent?: ReviewDraft[]
    /** the whole-file comment box (Comment on file in the ⋯ menu) */
    fileComposer: boolean
    onCloseFileComposer: () => void
    onAddDraft: (comment: ReviewComment) => boolean
    onEditDraft: (id: string, text: string) => void
    onDeleteDraft: (id: string) => void
    /** the kept text of the line box and of the whole-file box (BX1) */
    composingText?: ComposingText | null
    fileComposingText?: ComposingText | null
    onComposingChange?: (kind: 'line' | 'file', value: ComposingText | null) => void
    /** sends one comment to December at once; false when no chat took it (SN1-B) */
    onSendNow?: (comment: ReviewComment) => boolean
    /** a line to scroll to and mark, and the call that says it was handled (CH2) */
    lineFocus?: LineFocus | null
    onLineFocusDone?: (id: number) => void
}

const isCommentable = (line: DiffLine | undefined) =>
    Boolean(line && (line.type === 'added' || line.type === 'deleted' || line.type === 'context'))

/** the comment of a range of lines: new-file lines, or old-file lines for deleted lines only */
export const commentOfRange = (
    lines: DiffLine[],
    from: number,
    to: number,
    path: string
): Omit<ReviewComment, 'text'> | null => {
    const rows = lines.slice(Math.min(from, to), Math.max(from, to) + 1).filter(isCommentable)
    if (rows.length === 0) return null
    const newRows = rows.filter((row) => row.type !== 'deleted' && row.newLine !== undefined)
    const side: 'new' | 'old' = newRows.length > 0 ? 'new' : 'old'
    const numbers = (
        side === 'new' ? newRows.map((row) => row.newLine) : rows.map((row) => row.oldLine)
    ).filter((value): value is number => typeof value === 'number')
    if (numbers.length === 0) return null
    const startLine = Math.min(...numbers)
    const endLine = Math.max(...numbers)
    const quote = rows
        .map((row) => row.content)
        .join('\n')
        .slice(0, QUOTE_CHARS_MAX)
    return {
        path,
        startLine,
        ...(endLine !== startLine ? { endLine } : {}),
        side,
        ...(quote.trim() ? { quote } : {}),
    }
}

/** the index of the line a draft sits under: its last line on its side; -1 when gone */
export const anchorIndexOf = (lines: DiffLine[], draft: ReviewComment): number => {
    if (!draft.startLine) return -1
    const last = draft.endLine ?? draft.startLine
    for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i]!
        if (draft.side === 'old') {
            if (line.type === 'deleted' && line.oldLine === last) return i
        } else if (line.type !== 'deleted' && line.newLine === last && isCommentable(line)) {
            return i
        }
    }
    return -1
}

/** the index of a line by its number on a side; -1 when it is not in the diff */
export const lineIndexOf = (lines: DiffLine[], line: number, side?: 'old' | 'new'): number =>
    lines.findIndex((row) =>
        side === 'old'
            ? row.type === 'deleted' && row.oldLine === line
            : row.type !== 'deleted' && isCommentable(row) && row.newLine === line
    )

/** where a kept comment box sits again: its first and last line, or null when they are gone */
const rangeOf = (lines: DiffLine[], entry: ComposingText): { from: number; to: number } | null => {
    if (!entry.startLine) return null
    const from = lineIndexOf(lines, entry.startLine, entry.side)
    const to = anchorIndexOf(lines, entry)
    return from < 0 || to < 0 ? null : { from, to }
}

const sameRange = (a: Omit<ReviewComment, 'text'> | null, b: ComposingText | null | undefined) =>
    Boolean(
        a &&
        b &&
        a.startLine === b.startLine &&
        (a.endLine ?? a.startLine) === (b.endLine ?? b.startLine) &&
        (a.side ?? 'new') === (b.side ?? 'new')
    )

/** the width of the pane: comments under a wide line stay in view while the code scrolls */
const usePaneWidth = (ref: React.RefObject<HTMLDivElement | null>) => {
    const [width, setWidth] = React.useState<number | null>(null)
    React.useEffect(() => {
        const element = ref.current
        if (!element || typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(() => setWidth(element.clientWidth))
        observer.observe(element)
        setWidth(element.clientWidth)
        return () => observer.disconnect()
    }, [ref])
    return width
}

/** builds rows in steps as the end of the list scrolls in (DV4); all rows with no observer */
const useRowLimit = (total: number, resetKey: string) => {
    const [limit, setLimit] = React.useState(ROWS_PER_STEP)
    const sentinelRef = React.useRef<HTMLDivElement | null>(null)
    React.useEffect(() => setLimit(ROWS_PER_STEP), [resetKey])
    const hasObserver = typeof IntersectionObserver !== 'undefined'
    React.useEffect(() => {
        const sentinel = sentinelRef.current
        if (!sentinel || !hasObserver || limit >= total) return
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    setLimit((value) => value + ROWS_PER_STEP)
                }
            },
            { rootMargin: '600px 0px' }
        )
        observer.observe(sentinel)
        return () => observer.disconnect()
    }, [limit, total, hasObserver])
    return { limit: hasObserver ? limit : total, sentinelRef }
}

const machineNotice = (machine: MachineStatus): string | null => {
    if (machine === 'ready') return null
    if (machine === 'paused') return 'Sandbox paused'
    if (machine === 'starting') return 'Sandbox starting'
    return 'Sandbox not running'
}

/** picked lines (CC4): a soft light wash over the line's own colour, no strong colour */
const pickedWash = 'bg-[image:linear-gradient(rgba(237,237,239,0.06),rgba(237,237,239,0.06))]'
/** the 2px grey marker of a picked line, at the left of its gutter */
const pickedMarker = 'shadow-[inset_2px_0_0_#8E8D8C]'

/** the step buttons of the phone sheet (PH-B) */
const stepButtonClass =
    'flex h-8 w-8 items-center justify-center rounded-[8px] bg-[#262626] text-[#D6D5D4] hover:text-white disabled:opacity-40 disabled:cursor-default cursor-pointer outline-none'

const rowTone = (line: DiffLine, selected: boolean) => {
    const tone =
        line.type === 'added'
            ? { bg: 'bg-[#1D3027]', bar: 'bg-[#4ADE80]' }
            : line.type === 'deleted'
              ? { bg: 'bg-[#382222]', bar: 'bg-[#F87171]' }
              : { bg: 'bg-[#1F1F1F]', bar: 'bg-transparent' }
    return selected ? { bg: cn(tone.bg, pickedWash), bar: pickedMarker } : tone
}

const numberClass =
    'w-[42px] shrink-0 select-none text-right pr-2 text-[#6B7280] text-[12px] py-[1px]'

/** the hunk row: the line range, the function git names, and the button for hidden lines */
const HunkRow: React.FC<{
    line: DiffLine
    gapControl?: React.ReactNode
}> = ({ line, gapControl }) => (
    <div
        data-testid="diff-hunk"
        className="relative w-full font-mono text-[11.5px] leading-[1.9] text-[#8E8D8C] bg-[#1F1F1F] pl-[87px] pr-3 whitespace-pre select-text"
    >
        {gapControl}
        {line.content}
        {line.section && <span className="text-[#B9B8B6]"> {line.section}</span>}
    </div>
)

const NoteRow: React.FC<{ line: DiffLine }> = ({ line }) => (
    <div
        data-testid="diff-note"
        className="w-full font-sans text-[11.5px] leading-[1.9] text-[#8E8D8C] bg-[#1F1F1F] pl-[87px] pr-3 select-none"
    >
        {line.content}
    </div>
)

const GapButton: React.FC<{
    hidden: number | null
    onClick: () => void
    className?: string
}> = ({ hidden, onClick, className }) => {
    const label =
        hidden === null
            ? 'Show more lines'
            : `Show ${Math.min(hidden, EXPAND_STEP)} more ${hidden === 1 ? 'line' : 'lines'}`
    return (
        <button
            type="button"
            onClick={onClick}
            aria-label={label}
            title={label}
            className={cn(
                'flex h-[18px] w-[30px] items-center justify-center rounded-[4px] bg-[#2A2928] text-[#D6D5D4] hover:bg-[#363534] hover:text-white cursor-pointer',
                className
            )}
        >
            <UnfoldVertical className="h-3 w-3" />
        </button>
    )
}

export const FileDiff: React.FC<FileDiffProps> = ({
    file,
    sessionId,
    view,
    isPhone,
    machine,
    drafts,
    sent = [],
    fileComposer,
    onCloseFileComposer,
    onAddDraft,
    onEditDraft,
    onDeleteDraft,
    composingText = null,
    fileComposingText = null,
    onComposingChange,
    onSendNow,
    lineFocus = null,
    onLineFocusDone,
}) => {
    const lines = React.useMemo(() => withWordMarks(file.lines), [file.lines])
    const hash = React.useMemo(() => diffHash(file.diff), [file.diff])
    const outerRef = React.useRef<HTMLDivElement | null>(null)
    const paneWidth = usePaneWidth(outerRef)

    // the lines picked for a comment, by index in `lines`, and the comment box for them
    const [selection, setSelection] = React.useState<{ from: number; to: number } | null>(null)
    const [composing, setComposing] = React.useState(false)
    const [limitNotice, setLimitNotice] = React.useState<string | null>(null)
    // a kept box whose lines left the diff: it waits on top of the file (BX1)
    const [staleComposing, setStaleComposing] = React.useState<ComposingText | null>(null)
    // the text in the line box now, to keep it with a new range (PH-B)
    const composerTextRef = React.useRef('')
    // read when the file shows or its diff changes, not on every keystroke
    const composingRef = React.useRef(composingText)
    composingRef.current = composingText
    // the kept text is written a moment after typing stops (a write shows every file again),
    // at once for a clear, and before the file closes
    const onComposingChangeRef = React.useRef(onComposingChange)
    onComposingChangeRef.current = onComposingChange
    const pendingWritesRef = React.useRef<Map<'line' | 'file', ComposingText | null>>(new Map())
    const writeTimerRef = React.useRef<number | null>(null)
    const flushWrites = React.useCallback(() => {
        if (writeTimerRef.current !== null) window.clearTimeout(writeTimerRef.current)
        writeTimerRef.current = null
        const writes = pendingWritesRef.current
        pendingWritesRef.current = new Map()
        writes.forEach((value, kind) => onComposingChangeRef.current?.(kind, value))
    }, [])
    const writeComposing = (kind: 'line' | 'file', value: ComposingText | null) => {
        pendingWritesRef.current.set(kind, value)
        if (!value) {
            flushWrites()
            return
        }
        if (writeTimerRef.current !== null) window.clearTimeout(writeTimerRef.current)
        writeTimerRef.current = window.setTimeout(flushWrites, 400)
    }
    React.useEffect(() => flushWrites, [flushWrites])
    const draggingRef = React.useRef(false)
    const selectedFrom = selection ? Math.min(selection.from, selection.to) : -1
    const selectedTo = selection ? Math.max(selection.from, selection.to) : -1

    React.useEffect(() => {
        const onUp = () => {
            if (!draggingRef.current) return
            draggingRef.current = false
            setComposing(true)
        }
        document.addEventListener('mouseup', onUp)
        return () => document.removeEventListener('mouseup', onUp)
    }, [])

    // the file shows, or a new diff of it: a half-picked range would point at other code.
    // a kept box opens again under its lines, or on top when they are gone (BX1)
    React.useEffect(() => {
        const entry = composingRef.current
        const range = entry ? rangeOf(lines, entry) : null
        setSelection(range)
        setComposing(Boolean(range))
        setStaleComposing(entry?.startLine && !range ? entry : null)
    }, [hash, lines])

    const startPick = (index: number, extend: boolean) => {
        if (!isCommentable(lines[index])) return
        setLimitNotice(null)
        if (isPhone) {
            setSelection({ from: index, to: index })
            setComposing(true)
            return
        }
        setComposing(false)
        setSelection((current) =>
            extend && current ? { from: current.from, to: index } : { from: index, to: index }
        )
        draggingRef.current = true
    }
    const extendPick = (index: number) => {
        if (!draggingRef.current || !isCommentable(lines[index])) return
        setSelection((current) => (current ? { from: current.from, to: index } : current))
    }
    // closes the box; its kept text stays (a phone sheet swiped away)
    const closePick = () => {
        setSelection(null)
        setComposing(false)
        setLimitNotice(null)
    }
    // Cancel, Discard, or the comment added or sent: the kept text goes too
    const cancelPick = () => {
        closePick()
        composerTextRef.current = ''
        writeComposing('line', null)
    }
    const pickedComment = selection
        ? commentOfRange(lines, selection.from, selection.to, file.filePath)
        : null
    const keepText = (comment: Omit<ReviewComment, 'text'> | null, text: string) => {
        composerTextRef.current = text
        if (comment) writeComposing('line', text.trim() ? { ...comment, text } : null)
    }
    const submitPick = (text: string) => {
        if (!pickedComment) return
        if (!onAddDraft({ ...pickedComment, text })) {
            setLimitNotice(LIMIT_REACHED)
            return
        }
        cancelPick()
    }
    const sendPick = (text: string) => {
        if (!pickedComment || !onSendNow) return
        if (!onSendNow({ ...pickedComment, text })) {
            setLimitNotice(SEND_FAILED)
            return
        }
        cancelPick()
    }
    // the text a box opens with: the kept text of the same lines (BX1)
    const composerInitial = sameRange(pickedComment, composingText) ? composingText!.text : ''

    // the phone sheet takes one more line above or below (PH-B)
    const canGrowUp = selection !== null && isCommentable(lines[selectedFrom - 1])
    const canGrowDown = selection !== null && isCommentable(lines[selectedTo + 1])
    const grow = (from: number, to: number) => {
        setSelection({ from, to })
        keepText(commentOfRange(lines, from, to, file.filePath), composerTextRef.current)
    }

    // a line the chat asked for (CH2): scrolled to the middle and marked for a moment
    const [flashIndex, setFlashIndex] = React.useState(-1)
    const handledFocusRef = React.useRef<number | null>(null)
    const timersRef = React.useRef<number[]>([])
    React.useEffect(() => {
        if (!lineFocus || handledFocusRef.current === lineFocus.id) return
        handledFocusRef.current = lineFocus.id
        onLineFocusDone?.(lineFocus.id)
        const index = lineIndexOf(lines, lineFocus.line, lineFocus.side)
        if (index < 0) return
        setFlashIndex(index)
        // after the file itself scrolls in
        timersRef.current.push(
            window.setTimeout(() => {
                outerRef.current
                    ?.querySelector(`[data-line-index="${index}"]`)
                    ?.scrollIntoView?.({ block: 'center' })
            }, 80),
            window.setTimeout(() => setFlashIndex(-1), FLASH_MS)
        )
    }, [lineFocus, lines, onLineFocusDone])
    React.useEffect(() => {
        const timers = timersRef.current
        return () => timers.forEach((timer) => window.clearTimeout(timer))
    }, [])

    // drafts under their last line; a whole-file draft, or one whose lines changed, on top.
    // the comments of the last review sent come first, dimmed (AF-B)
    const { byIndex, onTop } = React.useMemo(() => {
        type Placed = { draft: ReviewDraft; outdated: boolean; isSent: boolean }
        const map = new Map<number, Placed[]>()
        const top: Placed[] = []
        const place = (draft: ReviewDraft, isSent: boolean) => {
            const index = anchorIndexOf(lines, draft)
            if (index < 0) top.push({ draft, outdated: Boolean(draft.startLine), isSent })
            else map.set(index, [...(map.get(index) ?? []), { draft, outdated: false, isSent }])
        }
        for (const draft of sent) place(draft, true)
        for (const draft of drafts) place(draft, false)
        return { byIndex: map, onTop: top }
    }, [drafts, sent, lines])

    // the hidden lines (VW4): read from the sandbox on the first click, never waking it
    const gaps = React.useMemo(() => {
        if (file.binary || file.action === 'deleted') return []
        const all = hiddenGaps(lines)
        return file.action === 'created' ? all.filter((gap) => gap.hunkIndex !== -1) : all
    }, [lines, file.binary, file.action])
    const [shown, setShown] = React.useState<Record<number, number>>({})
    const [wantFile, setWantFile] = React.useState(false)
    const [gapNotice, setGapNotice] = React.useState<string | null>(null)
    React.useEffect(() => {
        setShown({})
        setGapNotice(null)
    }, [hash])
    // the file is read from the session machine only when asked and only while it runs:
    // a look at hidden lines never wakes a paused sandbox
    const [fileRead, setFileRead] = React.useState<{
        hash: string
        data?: SessionFileContent
        failed?: boolean
    } | null>(null)
    // the diff whose file was asked for: one read per version of the file
    const requestedHashRef = React.useRef<string | null>(null)
    React.useEffect(() => {
        if (!wantFile || !sessionId || machine !== 'ready') return
        if (requestedHashRef.current === hash) return
        requestedHashRef.current = hash
        let live = true
        sessionFilesAPI
            .getSessionFile(sessionId, file.filePath)
            .then((data) => {
                if (live) setFileRead({ hash, data })
            })
            .catch((error: unknown) => {
                console.warn('[changes] could not read the file for hidden lines', error)
                if (live) setFileRead({ hash, failed: true })
            })
        return () => {
            live = false
            // a read cut short (a new diff, the tab closed) may be asked for again
            if (requestedHashRef.current === hash) requestedHashRef.current = null
        }
    }, [wantFile, sessionId, machine, hash, file.filePath])
    const fileQuery = {
        data: fileRead?.hash === hash ? fileRead.data : undefined,
        isError: Boolean(fileRead?.hash === hash && fileRead.failed),
    }
    const fileLines = React.useMemo(() => {
        const data = fileQuery.data
        if (!data || data.binary || data.truncated) return null
        const split = data.content.split('\n')
        if (split.length > 0 && split[split.length - 1] === '') split.pop()
        return split
    }, [fileQuery.data])
    const fileUnusable = Boolean(
        fileQuery.data && (fileQuery.data.binary || fileQuery.data.truncated)
    )
    const expandGap = (gap: HiddenGap) => {
        const notice = machineNotice(machine)
        if (notice && !fileLines) {
            setGapNotice(notice)
            return
        }
        setGapNotice(null)
        setWantFile(true)
        setShown((current) => ({
            ...current,
            [gap.hunkIndex]: (current[gap.hunkIndex] ?? 0) + EXPAND_STEP,
        }))
    }
    const gapInfo = (gap: HiddenGap) => {
        const count = shown[gap.hunkIndex] ?? 0
        const extra = fileLines ? gapLines(gap, fileLines, count) : []
        const hidden = gapHiddenCount(gap, fileLines ? fileLines.length : null, count)
        const canExpand = !fileUnusable && (hidden === null || hidden > 0)
        return { extra, hidden, canExpand }
    }
    const gapByHunk = new Map<number, HiddenGap>(gaps.map((gap) => [gap.hunkIndex, gap]))
    const endGap = gapByHunk.get(-1)

    const isSplit = view === 'split' && !isPhone
    const commentWidth = paneWidth ? { width: paneWidth } : undefined
    // where the code text starts: after the bar, two numbers and the + lane (BX3-A)
    const codeStart = isPhone ? 'pl-3 sm:pl-[99px]' : 'pl-3 sm:pl-[107px]'
    // a comment sits under its last line (CC5), lined up with the code text: in split view
    // under the side it belongs to. the open box keeps the picked lines' marker (CB2-B)
    const inlineCard = (
        key: string,
        node: React.ReactNode,
        side: 'old' | 'new' = 'new',
        marked = false
    ) =>
        isSplit ? (
            <div key={key} className="flex w-full">
                <div
                    className={cn(
                        'w-1/2 border-r border-[#262626] py-1.5 pl-[62px] pr-3',
                        marked && side === 'old' && pickedMarker
                    )}
                >
                    {side === 'old' && node}
                </div>
                <div
                    className={cn(
                        'w-1/2 py-1.5 pl-[62px] pr-3',
                        marked && side === 'new' && pickedMarker
                    )}
                >
                    {side === 'new' && node}
                </div>
            </div>
        ) : (
            <div
                key={key}
                className={cn('sticky left-0 py-1.5 pr-3', codeStart, marked && pickedMarker)}
                style={commentWidth}
            >
                {node}
            </div>
        )
    const draftCards = (index: number) =>
        (byIndex.get(index) ?? []).map(({ draft, isSent }) =>
            inlineCard(
                `${isSent ? 'sent' : 'draft'}-${draft.id}`,
                <DraftCard
                    draft={draft}
                    sent={isSent}
                    onEdit={(text) => onEditDraft(draft.id, text)}
                    onDelete={() => onDeleteDraft(draft.id)}
                    className={COMMENT_MAX}
                />,
                draft.side === 'old' ? 'old' : 'new'
            )
        )
    const composerAfter = (index: number) =>
        !isPhone && composing && pickedComment && index === selectedTo
            ? inlineCard(
                  'composer',
                  <CommentBox
                      key={`${pickedComment.startLine}-${pickedComment.endLine ?? ''}-${pickedComment.side ?? ''}`}
                      placeholder={commentPlaceholder(pickedComment)}
                      initial={composerInitial}
                      notice={limitNotice}
                      onSubmit={submitPick}
                      onCancel={cancelPick}
                      onTextChange={(text) => keepText(pickedComment, text)}
                      onSendNow={onSendNow ? sendPick : undefined}
                      className={COMMENT_MAX}
                  />,
                  pickedComment.side === 'old' ? 'old' : 'new',
                  true
              )
            : null

    // the gutter of a line: the numbers start a pick, the + shows on hover (desktop)
    const gutterProps = (index: number) => ({
        onMouseDown: (event: React.MouseEvent) => {
            if (isPhone || event.button !== 0) return
            event.preventDefault()
            startPick(index, event.shiftKey)
        },
        onClick: () => {
            if (isPhone) startPick(index, false)
        },
    })
    const plusButton = (index: number) =>
        isPhone ? null : (
            <button
                type="button"
                aria-label="Comment on this line"
                tabIndex={-1}
                onMouseDown={(event) => {
                    if (event.button !== 0) return
                    event.preventDefault()
                    event.stopPropagation()
                    startPick(index, event.shiftKey)
                }}
                className={cn(
                    'absolute left-[2px] top-[3px] z-[1] flex h-4 w-4 items-center justify-center rounded-[4px] bg-[#2A2928] text-[#EDEDEF] opacity-0 shadow-[0_0_0_1px_#3A3938] hover:bg-[#363534] group-hover/row:opacity-100 cursor-pointer'
                )}
            >
                <Plus className="h-3 w-3" strokeWidth={2.5} />
            </button>
        )

    const unifiedRow = (line: DiffLine, index: number, key: string, commentable: boolean) => {
        const selected = commentable && index >= selectedFrom && index <= selectedTo
        const tone = rowTone(line, selected)
        const added = line.type === 'added'
        const deleted = line.type === 'deleted'
        return (
            <div
                key={key}
                data-testid={commentable ? `diff-line-${index}` : undefined}
                data-line-index={commentable ? index : undefined}
                onMouseEnter={commentable ? () => extendPick(index) : undefined}
                className={cn(
                    'group/row relative w-full flex items-stretch font-mono text-[12.5px] leading-[1.65] text-[#E6E4E3] select-text',
                    tone.bg,
                    index >= 0 && index === flashIndex && pickedWash
                )}
            >
                <div className={cn('w-[3px] shrink-0', tone.bar)} />
                <div
                    className={cn(numberClass, commentable && 'cursor-pointer')}
                    {...(commentable ? gutterProps(index) : {})}
                >
                    {added ? '' : line.oldLine}
                </div>
                <div
                    className={cn(numberClass, commentable && 'cursor-pointer')}
                    {...(commentable ? gutterProps(index) : {})}
                >
                    {deleted ? '' : line.newLine}
                </div>
                {/* the + has its own lane, so it never covers a number (BX3-A) */}
                {!isPhone && (
                    <div className="relative w-5 shrink-0">{commentable && plusButton(index)}</div>
                )}
                <div className={cn('flex-1 py-[1px] whitespace-pre', isPhone ? 'px-3' : 'pr-3')}>
                    <CodeText
                        text={line.content}
                        marks={line.highlightRanges}
                        tone={added ? 'added' : deleted ? 'deleted' : undefined}
                    />
                </div>
            </div>
        )
    }

    const gapControlFor = (index: number) => {
        const gap = gapByHunk.get(index)
        if (!gap) return { before: null, control: undefined }
        const { extra, hidden, canExpand } = gapInfo(gap)
        return {
            before: extra,
            control: canExpand ? (
                <GapButton
                    hidden={hidden}
                    onClick={() => expandGap(gap)}
                    className="absolute left-[44px] top-[3px]"
                />
            ) : undefined,
        }
    }

    // the rows of the diff in order, with the hidden lines asked for
    const items: React.ReactNode[] = []
    if (isSplit) {
        const splitRows = toSplitRows(lines)
        const pairRow = (
            row: Extract<SplitRow, { kind: 'pair' }>,
            key: string,
            commentable: boolean
        ) => {
            const half = (
                entry: { line: DiffLine; index: number } | null,
                side: 'left' | 'right'
            ) => {
                if (!entry) return <div className="w-1/2 bg-[#1A1A1A]" />
                const { line, index } = entry
                const pickable = commentable && (side === 'right' || line.type === 'deleted')
                const selected = pickable && index >= selectedFrom && index <= selectedTo
                const tone =
                    line.type === 'context' && !selected
                        ? { bg: 'bg-[#1F1F1F]' }
                        : rowTone(line, selected)
                return (
                    <div
                        data-line-index={pickable ? index : undefined}
                        onMouseEnter={pickable ? () => extendPick(index) : undefined}
                        className={cn(
                            'group/row relative flex w-1/2 items-stretch',
                            tone.bg,
                            selected && pickedMarker,
                            pickable && index === flashIndex && pickedWash,
                            side === 'left' && 'border-r border-[#262626]'
                        )}
                    >
                        <div
                            className={cn(numberClass, pickable && 'cursor-pointer')}
                            {...(pickable ? gutterProps(index) : {})}
                        >
                            {side === 'left' ? line.oldLine : line.newLine}
                        </div>
                        <div className="relative w-5 shrink-0">{pickable && plusButton(index)}</div>
                        <div className="flex-1 min-w-0 pr-2.5 py-[1px] whitespace-pre-wrap break-all">
                            <CodeText
                                text={line.content}
                                marks={line.highlightRanges}
                                tone={
                                    line.type === 'added'
                                        ? 'added'
                                        : line.type === 'deleted'
                                          ? 'deleted'
                                          : undefined
                                }
                            />
                        </div>
                    </div>
                )
            }
            return (
                <div
                    key={key}
                    className="flex w-full font-mono text-[12.5px] leading-[1.65] text-[#E6E4E3]"
                >
                    {half(row.left, 'left')}
                    {half(row.right, 'right')}
                </div>
            )
        }
        for (const row of splitRows) {
            if (row.kind === 'full') {
                const { before, control } =
                    row.line.type === 'hunk'
                        ? gapControlFor(row.index)
                        : { before: null, control: undefined }
                for (const extra of before ?? []) {
                    items.push(
                        pairRow(
                            {
                                kind: 'pair',
                                left: { line: extra, index: -1 },
                                right: { line: extra, index: -1 },
                            },
                            `gap-${row.index}-${extra.newLine}`,
                            false
                        )
                    )
                }
                items.push(
                    row.line.type === 'hunk' ? (
                        <HunkRow key={`row-${row.index}`} line={row.line} gapControl={control} />
                    ) : (
                        <NoteRow key={`row-${row.index}`} line={row.line} />
                    )
                )
                continue
            }
            const indexes = [row.left?.index, row.right?.index].filter(
                (value): value is number => typeof value === 'number'
            )
            items.push(pairRow(row, `row-${indexes.join('-')}`, true))
            for (const index of [...new Set(indexes)]) {
                items.push(...draftCards(index))
                const composer = composerAfter(index)
                if (composer) items.push(composer)
            }
        }
    } else {
        lines.forEach((line, index) => {
            if (line.type === 'hunk') {
                const { before, control } = gapControlFor(index)
                for (const extra of before ?? []) {
                    items.push(unifiedRow(extra, -1, `gap-${index}-${extra.newLine}`, false))
                }
                items.push(<HunkRow key={`row-${index}`} line={line} gapControl={control} />)
                return
            }
            if (line.type === 'note') {
                items.push(<NoteRow key={`row-${index}`} line={line} />)
                return
            }
            items.push(unifiedRow(line, index, `row-${index}`, true))
            items.push(...draftCards(index))
            const composer = composerAfter(index)
            if (composer) items.push(composer)
        })
    }
    if (endGap) {
        const { extra, hidden, canExpand } = gapInfo(endGap)
        for (const line of extra) {
            items.push(
                isSplit ? (
                    <div
                        key={`end-${line.newLine}`}
                        className="flex w-full font-mono text-[12.5px] leading-[1.65] text-[#E6E4E3] bg-[#1F1F1F]"
                    >
                        <div className="flex w-1/2 border-r border-[#262626]">
                            <div className={numberClass}>{line.oldLine}</div>
                            <div className="w-5 shrink-0" />
                            <div className="flex-1 min-w-0 pr-2.5 py-[1px] whitespace-pre-wrap break-all">
                                <CodeText text={line.content} />
                            </div>
                        </div>
                        <div className="flex w-1/2">
                            <div className={numberClass}>{line.newLine}</div>
                            <div className="w-5 shrink-0" />
                            <div className="flex-1 min-w-0 pr-2.5 py-[1px] whitespace-pre-wrap break-all">
                                <CodeText text={line.content} />
                            </div>
                        </div>
                    </div>
                ) : (
                    unifiedRow(line, -1, `end-${line.newLine}`, false)
                )
            )
        }
        if (canExpand) {
            items.push(
                <div key="end-gap" className="relative h-[24px] w-full bg-[#1F1F1F]">
                    <GapButton
                        hidden={hidden}
                        onClick={() => expandGap(endGap)}
                        className="absolute left-[44px] top-[3px]"
                    />
                </div>
            )
        }
    }

    const { limit, sentinelRef } = useRowLimit(items.length, `${file.filePath}:${hash}:${view}`)

    // the whole-file box: from the ⋯ menu, or kept from before (BX1)
    const showFileComposer = fileComposer || Boolean(fileComposingText)
    const closeFileComposer = () => {
        setLimitNotice(null)
        writeComposing('file', null)
        onCloseFileComposer()
    }

    return (
        <div
            ref={outerRef}
            className="w-full shrink-0 flex flex-col bg-[#1F1F1F] border-b border-[#262626]"
        >
            {(onTop.length > 0 || showFileComposer || staleComposing) && (
                <div
                    className={cn(
                        'flex flex-col gap-3 bg-[var(--ws-bg,#191919)] py-2.5 pr-3',
                        codeStart
                    )}
                >
                    {onTop.map(({ draft, outdated, isSent }) => (
                        <DraftCard
                            key={`${isSent ? 'sent' : 'draft'}-${draft.id}`}
                            draft={draft}
                            outdated={outdated}
                            sent={isSent}
                            onEdit={(text) => onEditDraft(draft.id, text)}
                            onDelete={() => onDeleteDraft(draft.id)}
                            className={COMMENT_MAX}
                        />
                    ))}
                    {staleComposing && (
                        <CommentBox
                            placeholder={commentPlaceholder(staleComposing)}
                            initial={staleComposing.text}
                            notice={
                                limitNotice ?? `${reviewLineLabel(staleComposing)} · lines changed`
                            }
                            onSubmit={(text) => {
                                if (!onAddDraft({ ...staleComposing, text })) {
                                    setLimitNotice(LIMIT_REACHED)
                                    return
                                }
                                setStaleComposing(null)
                                setLimitNotice(null)
                                writeComposing('line', null)
                            }}
                            onCancel={() => {
                                setStaleComposing(null)
                                setLimitNotice(null)
                                writeComposing('line', null)
                            }}
                            onTextChange={(text) =>
                                writeComposing(
                                    'line',
                                    text.trim() ? { ...staleComposing, text } : null
                                )
                            }
                            className={COMMENT_MAX}
                        />
                    )}
                    {showFileComposer && (
                        <CommentBox
                            placeholder={commentPlaceholder({})}
                            initial={fileComposingText?.text ?? ''}
                            notice={limitNotice}
                            onSubmit={(text) => {
                                if (onAddDraft({ path: file.filePath, text })) closeFileComposer()
                                else setLimitNotice(LIMIT_REACHED)
                            }}
                            onCancel={closeFileComposer}
                            onTextChange={(text) =>
                                writeComposing(
                                    'file',
                                    text.trim() ? { path: file.filePath, text } : null
                                )
                            }
                            onSendNow={
                                onSendNow
                                    ? (text) => {
                                          if (onSendNow({ path: file.filePath, text })) {
                                              closeFileComposer()
                                          } else setLimitNotice(SEND_FAILED)
                                      }
                                    : undefined
                            }
                            className={COMMENT_MAX}
                        />
                    )}
                </div>
            )}
            {file.lines.length === 0 ? (
                <div className="py-2 pl-11 pr-4 text-[12px] text-[#8E8D8C] font-sans">
                    {file.binary
                        ? 'Binary file, not shown.'
                        : file.renamedFrom
                          ? `Renamed from ${file.renamedFrom}, no changes inside.`
                          : 'No lines changed.'}
                </div>
            ) : (
                <div
                    className={cn('py-0.5 w-full', isSplit ? '' : 'overflow-x-auto chat-scrollbar')}
                >
                    <div className={cn('min-w-full flex flex-col', !isSplit && 'w-max')}>
                        {items.slice(0, limit)}
                    </div>
                    {limit < items.length && <div ref={sentinelRef} className="h-px w-full" />}
                </div>
            )}
            {(gapNotice || fileQuery.isError || fileUnusable) && (
                <div className="py-1.5 pl-11 pr-4 font-sans text-[12px] text-[#8E8D8C]">
                    {gapNotice ??
                        (fileUnusable
                            ? 'This file is too large to show more lines.'
                            : 'Could not read the file.')}
                </div>
            )}
            {isPhone && (
                <BottomSheet
                    isOpen={composing && Boolean(pickedComment)}
                    onClose={closePick}
                    ariaLabel="Comment"
                    avoidKeyboard
                >
                    {pickedComment && (
                        <div className="flex flex-col gap-2 pb-2">
                            <div className="flex items-center gap-1.5 px-1">
                                <div className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[#EDEDEF]">
                                    {reviewLineLabel(pickedComment)}
                                </div>
                                <button
                                    type="button"
                                    aria-label="Add the line above"
                                    disabled={!canGrowUp}
                                    onClick={() => grow(selectedFrom - 1, selectedTo)}
                                    className={stepButtonClass}
                                >
                                    <ArrowUp className="h-4 w-4" />
                                </button>
                                <button
                                    type="button"
                                    aria-label="Add the line below"
                                    disabled={!canGrowDown}
                                    onClick={() => grow(selectedFrom, selectedTo + 1)}
                                    className={stepButtonClass}
                                >
                                    <ArrowDown className="h-4 w-4" />
                                </button>
                            </div>
                            {pickedComment.quote && (
                                <div className="px-1 font-mono text-[12.5px] text-[#8E8D8C] truncate">
                                    {pickedComment.quote.split('\n')[0]}
                                </div>
                            )}
                            <CommentBox
                                placeholder="Leave a comment"
                                initial={composerInitial}
                                notice={limitNotice}
                                onSubmit={submitPick}
                                onCancel={cancelPick}
                                onTextChange={(text) => keepText(pickedComment, text)}
                                onSendNow={onSendNow ? sendPick : undefined}
                            />
                        </div>
                    )}
                </BottomSheet>
            )}
        </div>
    )
}
