import { ChevronDown, ChevronRight, RefreshCw, X } from 'lucide-react'
import React from 'react'

import type { SessionCheckProblem } from '@/features/preview/api/sessionFiles'
import type { EditorCheckResult } from '@/features/preview/hooks/useEditorProblems'

import { problemSource } from '@/features/preview/lib/editorExtensions/problems'
import { folderOf, groupProblems, nameOf } from '@/features/preview/lib/editorFiles'
import { clampProblemsHeight, PROBLEMS_DEFAULT_HEIGHT } from '@/features/preview/lib/editorTabs'
import { Spinner } from '@/shared/components/ui/Spinner'
import { toCssPx } from '@/shared/lib/pageZoom'
import { cn } from '@/shared/lib/utils'

const headerButtonClass =
    'shrink-0 flex items-center gap-1 h-6 px-1.5 rounded-md text-[12px] text-[#8E8D8C] hover:text-white hover:bg-white/[0.06] active:bg-white/[0.06] outline-none cursor-pointer disabled:opacity-50 disabled:cursor-default disabled:hover:bg-transparent disabled:active:bg-transparent disabled:hover:text-[#8E8D8C]'

const SeverityIcon: React.FC<{ severity: SessionCheckProblem['severity'] }> = ({ severity }) =>
    severity === 'error' ? (
        <span aria-label="Error" className="shrink-0 w-3 text-center text-[10px] text-[#F87171]">
            ●
        </span>
    ) : (
        <span aria-label="Warning" className="shrink-0 w-3 text-center text-[10px] text-[#E2C08D]">
            ▲
        </span>
    )

/**
 * LY1-B: the Problems panel under the code. "Problems N" with ↻ Check and ✕; the rows
 * grouped by file (name, folder, count), then each problem: icon, message, and grey
 * `source(code) [line, col]`. A click opens the file there. The top edge drags (100-400).
 */
export const ProblemsPanel: React.FC<{
    result: EditorCheckResult | null
    isRunning: boolean
    canCheck: boolean
    height: number
    /** while dragging; `done` once the drag ends, so the height is kept */
    onHeightChange: (height: number, done: boolean) => void
    onCheck: () => void
    onClose: () => void
    onOpenProblem: (problem: SessionCheckProblem) => void
}> = ({ result, isRunning, canCheck, height, onHeightChange, onCheck, onClose, onOpenProblem }) => {
    const [folded, setFolded] = React.useState<Set<string>>(() => new Set())
    const [isDragging, setIsDragging] = React.useState(false)
    const problems = React.useMemo(() => result?.problems ?? [], [result])
    const groups = React.useMemo(() => groupProblems(problems), [problems])

    const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return
        event.preventDefault()
        const startY = event.clientY
        const startHeight = height
        let last = startHeight
        setIsDragging(true)
        const onMove = (move: PointerEvent) => {
            last = clampProblemsHeight(startHeight - toCssPx(move.clientY - startY))
            onHeightChange(last, false)
        }
        const onUp = () => {
            setIsDragging(false)
            onHeightChange(last, true)
            window.removeEventListener('pointermove', onMove)
            window.removeEventListener('pointerup', onUp)
        }
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
    }

    const toggle = (path: string) =>
        setFolded((prev) => {
            const next = new Set(prev)
            if (next.has(path)) next.delete(path)
            else next.add(path)
            return next
        })

    const line = (text: string) => (
        <div className="px-3 py-1 text-[12.5px] text-[#8F8E8D]">{text}</div>
    )

    const body = result?.error
        ? line(result.error)
        : !result
          ? isRunning
              ? null
              : line('Not checked yet')
          : result.ran.length === 0
            ? line('No typecheck or lint found')
            : problems.length === 0
              ? line('No problems')
              : groups.map((group) => {
                    const isFolded = folded.has(group.path)
                    return (
                        <div key={group.path} data-testid="problems-file">
                            <button
                                type="button"
                                title={group.path}
                                aria-expanded={!isFolded}
                                onClick={() => toggle(group.path)}
                                className="w-full flex items-center gap-1.5 pl-2 pr-3 h-[22px] text-left text-[12.5px] text-[#D6D5D4] hover:bg-white/[0.03] active:bg-white/[0.03] outline-none cursor-pointer"
                            >
                                {isFolded ? (
                                    <ChevronRight className="w-3 h-3 shrink-0 opacity-70" />
                                ) : (
                                    <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
                                )}
                                <span className="shrink-0">{nameOf(group.path)}</span>
                                <span className="min-w-0 truncate text-[#6B6A69]">
                                    {folderOf(group.path)}
                                </span>
                                <span className="shrink-0 text-[#6B6A69] tabular-nums">
                                    {group.problems.length}
                                </span>
                            </button>
                            {!isFolded &&
                                group.problems.map((problem, index) => (
                                    <button
                                        key={`${problem.line}:${problem.column}:${index}`}
                                        type="button"
                                        data-testid="problem-row"
                                        title={`${problem.path}:${problem.line}:${problem.column}`}
                                        onClick={() => onOpenProblem(problem)}
                                        className="w-full flex items-center gap-2 pl-[30px] pr-3 h-[22px] text-left text-[12.5px] text-[#D6D5D4] hover:bg-white/[0.03] active:bg-white/[0.03] outline-none cursor-pointer"
                                    >
                                        <SeverityIcon severity={problem.severity} />
                                        <span className="min-w-0 truncate">{problem.message}</span>
                                        <span className="shrink-0 text-[#6B6A69] whitespace-nowrap">
                                            {problemSource(problem)} [{problem.line},{' '}
                                            {problem.column}]
                                        </span>
                                    </button>
                                ))}
                        </div>
                    )
                })

    return (
        <section
            aria-label="Problems"
            data-testid="problems-panel"
            style={{ height }}
            className="relative shrink-0 flex flex-col border-t border-[#242323] min-h-0"
        >
            <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize the Problems panel"
                aria-valuenow={height}
                onPointerDown={startDrag}
                onDoubleClick={() => onHeightChange(PROBLEMS_DEFAULT_HEIGHT, true)}
                className="group/handle absolute left-0 right-0 -top-[3px] h-[6px] z-10 cursor-row-resize"
            >
                {/* review R9: the grey line of the chat split, not a blue bar */}
                <div
                    className={cn(
                        'absolute left-3 right-3 top-[2px] h-[2px] rounded-full transition-colors duration-100',
                        isDragging ? 'bg-[#8E8D8C]' : 'group-hover/handle:bg-[#5A5A5E]'
                    )}
                />
            </div>
            <div className="h-[30px] shrink-0 flex items-center gap-2 pl-3 pr-2 text-[12.5px]">
                <span className="font-medium text-white">
                    Problems{problems.length > 0 ? ` ${problems.length}` : ''}
                </span>
                {isRunning && (
                    <span className="flex items-center gap-1 text-[12px] text-[#8E8D8C]">
                        <Spinner className="w-3 h-3" />
                        Checking…
                    </span>
                )}
                <span className="flex-1" />
                <button
                    type="button"
                    onClick={onCheck}
                    disabled={!canCheck || isRunning}
                    className={headerButtonClass}
                >
                    <RefreshCw className="w-3 h-3" />
                    Check
                </button>
                <button
                    type="button"
                    aria-label="Close problems"
                    title="Close"
                    onClick={onClose}
                    className={cn(headerButtonClass, 'px-1')}
                >
                    <X className="w-3.5 h-3.5" />
                </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden pb-1 chat-scrollbar">
                {body}
            </div>
        </section>
    )
}
