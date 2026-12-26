import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal } from '@xterm/xterm'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import React from 'react'
// @ts-expect-error -- CSS file import lacks TypeScript declarations
import '@xterm/xterm/css/xterm.css'

import {
    findCountText,
    isCopyKey,
    isFindKey,
    localhostPort,
    selectionForChat,
} from '@/features/preview/lib/terminalHelpers'
import { pageZoom } from '@/shared/lib/pageZoom'
import { cn } from '@/shared/lib/utils'

export interface XtermViewProps {
    /** the terminal is made: the owner writes to it and reads its keys */
    onReady: (xterm: Terminal) => (() => void) | void
    /** read only: the log of a process (TM3-B) */
    readOnly?: boolean
    /** shown now: the screen fits its box and takes the keys */
    isActive: boolean
    /** a new size in cells, after a fit */
    onResize?: (cols: number, rows: number) => void
    /** TM4: puts the picked text in the prompt box */
    onAddToChat?: (text: string) => void
    /** TM4: a localhost:port link opens that port in the Computer tab */
    onOpenPort?: (port: number) => void
    /** no focus on show: a phone opens its keyboard on focus */
    focusOnShow?: boolean
    /** the text size in px: 13, or 12 on a phone (review U3) */
    fontSize?: number
    className?: string
    children?: React.ReactNode
}

/** review U2: the 16 colours a touch softer than plain Tailwind, blue is the app's #87B2F4 */
const THEME_COLOURS = {
    foreground: '#E4E4E7',
    cursor: '#D6D5D4',
    selectionBackground: 'rgba(255, 255, 255, 0.18)',
    black: '#18181B',
    red: '#E57373',
    green: '#6FB98A',
    yellow: '#D9B46A',
    blue: '#7AA5E8',
    magenta: '#B79AE0',
    cyan: '#6FBCC8',
    white: '#E4E4E7',
    brightBlack: '#71717A',
    brightRed: '#F28B82',
    brightGreen: '#7EC699',
    brightYellow: '#E5C07B',
    brightBlue: '#87B2F4',
    brightMagenta: '#C9B1EC',
    brightCyan: '#7FC8D4',
    brightWhite: '#FFFFFF',
}

/** review V1-B: every match marked, the current one brighter (the app's #87B2F4) */
const FIND_DECORATIONS = {
    matchBackground: '#87B2F447',
    matchOverviewRuler: '#87B2F4',
    activeMatchBackground: '#87B2F499',
    activeMatchColorOverviewRuler: '#87B2F4',
}

const findIconButtonClass =
    'shrink-0 flex items-center justify-center w-5 h-5 rounded-md text-[#B9B8B6] hover:text-white hover:bg-[#2A2A2A] active:bg-[#2A2A2A] outline-none cursor-pointer disabled:opacity-50 disabled:cursor-default disabled:hover:bg-transparent disabled:active:bg-transparent'

const writeClipboard = (text: string) => {
    if (!text || typeof navigator === 'undefined' || !navigator.clipboard) return
    navigator.clipboard.writeText(text).catch((error: unknown) => {
        console.warn('[Terminal] could not copy', error)
    })
}

/**
 * One xterm screen of the Terminal tab: a shell or a process log. It fits its box, finds
 * text with ctrl+shift+f or cmd+f, opens links (localhost:port in Computer), copies with ctrl+shift+c,
 * and with ctrl+c while text is picked, pastes with ctrl+shift+v, and offers "Add to chat" on a selection (TM4).
 */
export const XtermView: React.FC<XtermViewProps> = ({
    onReady,
    readOnly = false,
    isActive,
    onResize,
    onAddToChat,
    onOpenPort,
    focusOnShow = true,
    fontSize = 13,
    className,
    children,
}) => {
    const boxRef = React.useRef<HTMLDivElement>(null)
    const hostRef = React.useRef<HTMLDivElement>(null)
    const xtermRef = React.useRef<Terminal | null>(null)
    const fitRef = React.useRef<FitAddon | null>(null)
    const searchRef = React.useRef<SearchAddon | null>(null)
    const searchInputRef = React.useRef<HTMLInputElement>(null)
    const [isSearchOpen, setIsSearchOpen] = React.useState(false)
    const [term, setTerm] = React.useState('')
    // review V1-B: "2 of 14"; null while the field is empty
    const [results, setResults] = React.useState<{ index: number; count: number } | null>(null)
    // where the mouse let go of a selection: "Add to chat" shows there
    const [picked, setPicked] = React.useState<{ top: number; left: number } | null>(null)
    const lastUpRef = React.useRef<{ top: number; left: number } | null>(null)

    // the latest handlers, so the terminal is made once
    const handlersRef = React.useRef({ onReady, onResize, onOpenPort, onAddToChat })
    // the size the terminal is made with; a later change is set on it below
    const fontSizeRef = React.useRef(fontSize)
    handlersRef.current = { onReady, onResize, onOpenPort, onAddToChat }

    const fit = React.useCallback(() => {
        const xterm = xtermRef.current
        const host = hostRef.current
        if (!xterm || !fitRef.current || !host || host.clientWidth === 0) return
        try {
            fitRef.current.fit()
            handlersRef.current.onResize?.(xterm.cols, xterm.rows)
        } catch {
            // Intentionally swallowed: a box with no size yet is fitted on its next resize
        }
    }, [])

    const openSearch = React.useCallback(() => {
        setIsSearchOpen(true)
        // the field is in the page after this render
        window.setTimeout(() => searchInputRef.current?.select(), 0)
    }, [])

    React.useEffect(() => {
        const host = hostRef.current
        if (!host) return
        // the tab's background: the panel tone, or the chat's on a phone (--ws-bg)
        const background = getComputedStyle(host).getPropertyValue('--ws-bg').trim() || '#191919'
        const xterm = new Terminal({
            theme: { ...THEME_COLOURS, background, cursorAccent: background },
            fontFamily:
                '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            // the host undoes the page zoom (see below), so the font carries it instead
            fontSize: Math.round(fontSizeRef.current * pageZoom()),
            lineHeight: 1.4,
            // a still thin line that never blinks: light with the focus, grey without it
            // (the grey is in index.css, .xterm-rows:not(.xterm-focus))
            cursorBlink: false,
            cursorStyle: 'bar',
            cursorWidth: 1,
            cursorInactiveStyle: readOnly ? 'none' : 'bar',
            disableStdin: readOnly,
            convertEol: true,
            allowProposedApi: true,
            scrollback: 5000,
        })
        const fitAddon = new FitAddon()
        const search = new SearchAddon()
        xterm.loadAddon(fitAddon)
        xterm.loadAddon(search)
        // review F1: an emoji or a CJK letter takes two cells, so the next letter is not covered
        xterm.loadAddon(new Unicode11Addon())
        xterm.unicode.activeVersion = '11'
        const searchResults = search.onDidChangeResults(({ resultIndex, resultCount }) =>
            setResults({ index: resultIndex, count: resultCount })
        )
        xterm.loadAddon(
            new WebLinksAddon((event, uri) => {
                event.preventDefault()
                const port = localhostPort(uri)
                const openPort = handlersRef.current.onOpenPort
                if (port !== null && openPort) {
                    openPort(port)
                    return
                }
                if (/^https?:\/\//i.test(uri)) window.open(uri, '_blank', 'noopener,noreferrer')
            })
        )
        xterm.open(host)
        xtermRef.current = xterm
        fitRef.current = fitAddon
        searchRef.current = search

        xterm.attachCustomKeyEventHandler((event) => {
            if (event.type !== 'keydown') return true
            const key = event.key.toLowerCase()
            // review V2-B: ctrl+f stays the shell's (forward a letter, less and vim page down)
            if (isFindKey(event)) {
                event.preventDefault()
                openSearch()
                return false
            }
            // review V3-B: ctrl+c copies picked text; with nothing picked it stops the program
            if (isCopyKey(event, xterm.hasSelection())) {
                event.preventDefault()
                writeClipboard(xterm.getSelection())
                if (!event.shiftKey) {
                    xterm.clearSelection()
                    setPicked(null)
                }
                return false
            }
            if (event.ctrlKey && event.shiftKey && key === 'v') {
                event.preventDefault()
                if (!readOnly && navigator.clipboard?.readText) {
                    navigator.clipboard
                        .readText()
                        .then((text) => {
                            if (text) xterm.paste(text)
                        })
                        .catch((error: unknown) => {
                            console.warn('[Terminal] could not paste', error)
                        })
                }
                return false
            }
            return true
        })

        const selection = xterm.onSelectionChange(() => {
            if (!xterm.hasSelection() || !xterm.getSelection().trim()) {
                setPicked(null)
                return
            }
            setPicked(lastUpRef.current)
        })

        // index.css keeps the scrollbar in sight while there is something to scroll, like the
        // other tabs (xterm fades it out)
        const markScrolls = () =>
            host.toggleAttribute('data-scrolls', xterm.buffer.active.baseY > 0)
        // xterm.dispose() ends these listeners
        xterm.onScroll(markScrolls)
        xterm.onWriteParsed(markScrolls)
        xterm.onResize(markScrolls)
        xterm.buffer.onBufferChange(markScrolls)

        const cleanup = handlersRef.current.onReady(xterm)
        fit()

        const observer = new ResizeObserver(() => fit())
        observer.observe(host)

        return () => {
            observer.disconnect()
            selection.dispose()
            searchResults.dispose()
            if (typeof cleanup === 'function') cleanup()
            xterm.dispose()
            xtermRef.current = null
            fitRef.current = null
            searchRef.current = null
        }
    }, [readOnly, fit, openSearch])

    // a new text size (a phone turned into a wide screen): the cells change, so fit again
    React.useEffect(() => {
        const xterm = xtermRef.current
        if (!xterm || fontSizeRef.current === fontSize) return
        fontSizeRef.current = fontSize
        xterm.options.fontSize = Math.round(fontSize * pageZoom())
        fit()
    }, [fontSize, fit])

    // shown again: fit the box it has now, and take the keys
    React.useEffect(() => {
        if (!isActive) return
        fit()
        if (focusOnShow) xtermRef.current?.focus()
    }, [isActive, fit, focusOnShow])

    const onMouseUp = (event: React.MouseEvent) => {
        const box = boxRef.current?.getBoundingClientRect()
        if (!box) return
        const left = Math.min(Math.max(event.clientX - box.left, 8), Math.max(box.width - 110, 8))
        const top = Math.min(event.clientY - box.top + 10, Math.max(box.height - 34, 8))
        lastUpRef.current = { top, left }
        if (xtermRef.current?.hasSelection() && xtermRef.current.getSelection().trim()) {
            setPicked(lastUpRef.current)
        }
    }

    const find = (text: string, backwards: boolean, incremental = false) => {
        const search = searchRef.current
        if (!search) return
        if (!text) {
            search.clearDecorations()
            xtermRef.current?.clearSelection()
            setResults(null)
            return
        }
        const options = { decorations: FIND_DECORATIONS, incremental }
        const found = backwards
            ? search.findPrevious(text, options)
            : search.findNext(text, options)
        if (!found) setResults({ index: -1, count: 0 })
    }

    const closeSearch = () => {
        setIsSearchOpen(false)
        setResults(null)
        searchRef.current?.clearDecorations()
        xtermRef.current?.clearSelection()
        xtermRef.current?.focus()
    }

    const countText = findCountText(term, results)

    const addToChat = () => {
        const xterm = xtermRef.current
        const text = xterm ? selectionForChat(xterm.getSelection()) : ''
        if (text) handlersRef.current.onAddToChat?.(text)
        xterm?.clearSelection()
        setPicked(null)
    }

    return (
        <div ref={boxRef} className={cn('absolute inset-0', className)} onMouseUp={onMouseUp}>
            <div
                ref={hostRef}
                // xterm maps the mouse with its own cell sizes, which a zoomed page throws
                // off: the host is drawn at zoom 1 on wide screens too
                // no padding on the right: xterm keeps 14px there for its scrollbar, at the edge
                className="absolute inset-0 pl-[calc(14px*var(--zoom,1))] py-[calc(8px*var(--zoom,1))] overflow-hidden [zoom:calc(1/var(--zoom))]"
            />

            {isSearchOpen && (
                // review V1-B: the Editor tab's find bar, without replace
                <div
                    role="search"
                    aria-label="Find"
                    data-testid="terminal-find"
                    className="absolute top-2 right-3 z-20 w-[320px] max-w-[calc(100%-24px)] flex items-center gap-1 p-1.5 rounded-lg bg-[#1F1F1F] border border-[#2C2C2C] shadow-[0_8px_24px_rgba(0,0,0,0.45)] text-[12px] text-[#8F8E8D] font-sans"
                >
                    <div className="flex-1 min-w-0 flex items-center rounded-md border border-[#2E2D2C] bg-[#141414] focus-within:border-[#5A5A5A] px-2 h-[26px]">
                        <input
                            ref={searchInputRef}
                            type="text"
                            aria-label="Find"
                            placeholder="Find"
                            value={term}
                            onChange={(event) => {
                                setTerm(event.target.value)
                                // every match is marked while typing, from the current one on
                                find(event.target.value, false, true)
                            }}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                    event.preventDefault()
                                    find(term, event.shiftKey)
                                } else if (event.key === 'Escape') {
                                    event.preventDefault()
                                    closeSearch()
                                }
                            }}
                            className="flex-1 min-w-0 bg-transparent text-[13px] text-[#EDEDEF] placeholder-[#6B6A69] outline-none"
                        />
                    </div>
                    <span
                        data-testid="terminal-find-count"
                        className={cn(
                            'shrink-0 min-w-[62px] text-right text-[11.5px] tabular-nums whitespace-nowrap',
                            countText === 'No results' ? 'text-[#F48771]' : 'text-[#8F8E8D]'
                        )}
                    >
                        {countText}
                    </span>
                    <button
                        type="button"
                        aria-label="Previous match"
                        title="Previous match"
                        disabled={!term}
                        onClick={() => find(term, true)}
                        className={findIconButtonClass}
                    >
                        <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                        type="button"
                        aria-label="Next match"
                        title="Next match"
                        disabled={!term}
                        onClick={() => find(term, false)}
                        className={findIconButtonClass}
                    >
                        <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                        type="button"
                        aria-label="Close find"
                        title="Close"
                        onClick={closeSearch}
                        className={findIconButtonClass}
                    >
                        <X className="w-3.5 h-3.5" />
                    </button>
                </div>
            )}

            {picked && onAddToChat && (
                <button
                    type="button"
                    data-testid="terminal-add-to-chat"
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseUp={(event) => event.stopPropagation()}
                    onClick={addToChat}
                    style={{ top: picked.top, left: picked.left }}
                    className="absolute z-20 px-2.5 py-1 rounded-[7px] bg-[#262626] text-[12px] font-medium text-white font-sans shadow-[0_4px_14px_rgba(0,0,0,0.45)] hover:bg-[#2E2E2E] active:bg-[#2E2E2E] outline-none cursor-pointer"
                >
                    Add to chat
                </button>
            )}

            {children}
        </div>
    )
}
