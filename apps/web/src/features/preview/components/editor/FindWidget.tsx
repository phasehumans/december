import {
    findNext,
    findPrevious,
    getSearchQuery,
    openSearchPanel,
    replaceAll,
    replaceNext,
    SearchQuery,
    searchPanelOpen,
    setSearchQuery,
} from '@codemirror/search'
import { EditorSelection } from '@codemirror/state'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Replace, ReplaceAll, X } from 'lucide-react'
import React from 'react'

import { editorPopoverClass } from './QuickOpen'
import { NO_SEARCH_FLAGS, SearchToggles, type SearchFlags } from './SearchToggles'

import type { EditorView } from '@codemirror/view'

import { cn } from '@/shared/lib/utils'

// more hits than this show as "1000+"
const MAX_COUNT = 1000

const iconButtonClass =
    'shrink-0 flex items-center justify-center w-5 h-5 rounded-md text-[#B9B8B6] hover:text-white hover:bg-[#2A2A2A] active:bg-[#2A2A2A] outline-none cursor-pointer disabled:opacity-50 disabled:cursor-default disabled:hover:bg-transparent disabled:active:bg-transparent'

const inputBoxClass =
    'flex-1 min-w-0 flex items-center gap-1 rounded-md border border-[#2E2D2C] bg-[#141414] focus-within:border-[#5A5A5A] pl-2 pr-0.5 h-[26px]'

/** "3 of 14", "No results", or nothing while the box is empty */
export const findCountText = (view: EditorView | null, text: string): string => {
    if (!view || !text) return ''
    const query = getSearchQuery(view.state)
    if (!query.valid || !query.search) return 'No results'
    const main = view.state.selection.main
    const cursor = query.getCursor(view.state)
    let total = 0
    let current = 0
    for (let step = cursor.next(); !step.done; step = cursor.next()) {
        total += 1
        if (step.value.from === main.from && step.value.to === main.to) current = total
        if (total >= MAX_COUNT) break
    }
    if (total === 0) return 'No results'
    const all = total >= MAX_COUNT ? `${MAX_COUNT}+` : String(total)
    return current ? `${current} of ${all}` : `${all} found`
}

/**
 * CA9: find (and replace) in the open file, a box at the top right over the code. The
 * chevron shows the Replace row; Aa, ab and .* in the box; "3 of 14"; ↑ ↓ ✕. Enter goes to
 * the next hit, ⇧Enter the one before, Esc closes. It drives @codemirror/search, so the
 * hits are marked in the code and on the ruler.
 */
export const FindWidget: React.FC<{
    getView: () => EditorView | null
    /** a new id each time ⌘F / ⌘⌥F asks; `seed` is the picked text */
    request: { id: number; replace: boolean; seed: string }
    readOnly: boolean
    onClose: () => void
}> = ({ getView, request, readOnly, onClose }) => {
    const inputRef = React.useRef<HTMLInputElement | null>(null)
    const replaceRef = React.useRef<HTMLInputElement | null>(null)
    const [text, setText] = React.useState(request.seed)
    const [replaceText, setReplaceText] = React.useState('')
    const [flags, setFlags] = React.useState<SearchFlags>(NO_SEARCH_FLAGS)
    const [showReplace, setShowReplace] = React.useState(request.replace)
    const [, setTick] = React.useState(0)

    // each ask: the picked text goes in, the box takes the focus
    React.useEffect(() => {
        if (request.seed) setText(request.seed)
        if (request.replace) setShowReplace(true)
        const view = getView()
        if (view && !searchPanelOpen(view.state)) openSearchPanel(view)
        const focus = () => {
            const input = request.replace && request.seed ? replaceRef.current : inputRef.current
            input?.focus()
            input?.select()
        }
        // the panel's own focus runs first
        setTimeout(focus, 0)
    }, [getView, request])

    // the query follows the box; typing goes to the first hit from where the cursor is
    const lastSearchRef = React.useRef<string | null>(null)
    React.useEffect(() => {
        const view = getView()
        if (!view) return
        const query = new SearchQuery({
            search: text,
            caseSensitive: flags.matchCase,
            wholeWord: flags.word,
            regexp: flags.regex,
            replace: replaceText,
        })
        if (!query.eq(getSearchQuery(view.state))) {
            view.dispatch({ effects: setSearchQuery.of(query) })
        }
        const key = `${text}\u0000${flags.matchCase}${flags.word}${flags.regex}`
        if (lastSearchRef.current !== key) {
            lastSearchRef.current = key
            if (text && query.valid) {
                const from = view.state.selection.main.from
                view.dispatch({ selection: EditorSelection.cursor(from) })
                findNext(view)
            }
        }
        setTick((tick) => tick + 1)
    }, [getView, text, replaceText, flags])

    // read on each render: the Editor renders again when the text or the cursor moves
    const count = findCountText(getView(), text)

    const run = (command: (target: EditorView) => boolean) => {
        const target = getView()
        if (!target) return
        command(target)
        setTick((tick) => tick + 1)
    }

    return (
        <div
            role="search"
            aria-label="Find"
            data-testid="editor-find"
            onKeyDown={(event) => {
                if (event.key === 'Escape') {
                    event.preventDefault()
                    event.stopPropagation()
                    onClose()
                }
            }}
            className={cn(
                editorPopoverClass,
                'absolute right-[18px] top-1 z-20 w-[360px] max-w-[calc(100%-36px)] flex flex-col gap-1 p-1.5 text-[12px] text-[#8F8E8D] animate-popover-in'
            )}
        >
            <div className="flex items-center gap-1">
                <button
                    type="button"
                    aria-label={showReplace ? 'Hide replace' : 'Show replace'}
                    aria-expanded={showReplace}
                    onClick={() => setShowReplace((shown) => !shown)}
                    className={iconButtonClass}
                >
                    {showReplace ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                    )}
                </button>
                <div className={inputBoxClass}>
                    <input
                        ref={inputRef}
                        value={text}
                        aria-label="Find"
                        placeholder="Find"
                        onChange={(event) => setText(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault()
                                run(event.shiftKey ? findPrevious : findNext)
                            }
                        }}
                        className="flex-1 min-w-0 bg-transparent text-[13px] text-[#EDEDEF] placeholder-[#6B6A69] outline-none"
                    />
                    <SearchToggles flags={flags} onChange={setFlags} />
                </div>
                <span
                    data-testid="editor-find-count"
                    className={cn(
                        'shrink-0 min-w-[62px] text-right text-[11.5px] tabular-nums whitespace-nowrap',
                        count === 'No results' && text ? 'text-[#F48771]' : 'text-[#8F8E8D]'
                    )}
                >
                    {count}
                </span>
                <button
                    type="button"
                    aria-label="Previous match"
                    title="Previous match"
                    disabled={!text}
                    onClick={() => run(findPrevious)}
                    className={iconButtonClass}
                >
                    <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                    type="button"
                    aria-label="Next match"
                    title="Next match"
                    disabled={!text}
                    onClick={() => run(findNext)}
                    className={iconButtonClass}
                >
                    <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                    type="button"
                    aria-label="Close find"
                    title="Close"
                    onClick={onClose}
                    className={iconButtonClass}
                >
                    <X className="w-3.5 h-3.5" />
                </button>
            </div>
            {showReplace && (
                <div className="flex items-center gap-1">
                    <span className="w-5 shrink-0" />
                    <div className={inputBoxClass}>
                        <input
                            ref={replaceRef}
                            value={replaceText}
                            aria-label="Replace"
                            placeholder="Replace"
                            disabled={readOnly}
                            onChange={(event) => setReplaceText(event.target.value)}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                    event.preventDefault()
                                    run(event.metaKey || event.ctrlKey ? replaceAll : replaceNext)
                                }
                            }}
                            className="flex-1 min-w-0 bg-transparent text-[13px] text-[#EDEDEF] placeholder-[#6B6A69] outline-none disabled:opacity-50"
                        />
                    </div>
                    <span className="shrink-0 min-w-[62px]" />
                    <button
                        type="button"
                        aria-label="Replace"
                        title="Replace"
                        disabled={!text || readOnly}
                        onClick={() => run(replaceNext)}
                        className={iconButtonClass}
                    >
                        <Replace className="w-3.5 h-3.5" />
                    </button>
                    <button
                        type="button"
                        aria-label="Replace all"
                        title="Replace all"
                        disabled={!text || readOnly}
                        onClick={() => run(replaceAll)}
                        className={iconButtonClass}
                    >
                        <ReplaceAll className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-5 shrink-0" />
                </div>
            )}
        </div>
    )
}
