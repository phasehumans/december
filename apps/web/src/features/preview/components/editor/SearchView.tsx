import { useQuery } from '@tanstack/react-query'
import { CaseSensitive, ChevronDown, ChevronRight } from 'lucide-react'
import React from 'react'

import { FileIcon } from './FileIcon'

import { sessionFilesAPI, type SessionFileSearchMatch } from '@/features/preview/api/sessionFiles'
import { folderOf, nameOf, splitSearchPreview } from '@/features/preview/lib/editorFiles'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { cn } from '@/shared/lib/utils'

const SEARCH_DELAY_MS = 300

/** the matches of one file, in the order the machine found them */
const groupByFile = (matches: SessionFileSearchMatch[]) => {
    const groups = new Map<string, SessionFileSearchMatch[]>()
    for (const match of matches) {
        const list = groups.get(match.path)
        if (list) list.push(match)
        else groups.set(match.path, [match])
    }
    return Array.from(groups, ([path, rows]) => ({ path, rows }))
}

/**
 * Search in files (I6): fixed text in the files of the session machine, grouped by file
 * with a count, the match marked. A click opens the file at that line.
 */
export const SearchView: React.FC<{
    sessionId?: string
    isReady: boolean
    /** a new id each time ⌘⇧F asks for the box, with the picked text to search for */
    focusRequest: { id: number; seed: string } | null
    onOpenMatch: (path: string, line: number) => void
}> = ({ sessionId, isReady, focusRequest, onOpenMatch }) => {
    const inputRef = React.useRef<HTMLInputElement | null>(null)
    const [text, setText] = React.useState('')
    const [matchCase, setMatchCase] = React.useState(false)
    const [query, setQuery] = React.useState('')
    const [folded, setFolded] = React.useState<Set<string>>(() => new Set())

    // a new session: nothing of the last search stays
    React.useEffect(() => {
        setText('')
        setQuery('')
        setFolded(new Set())
    }, [sessionId])

    React.useEffect(() => {
        if (!focusRequest) return
        if (focusRequest.seed) {
            setText(focusRequest.seed)
            setQuery(focusRequest.seed)
        }
        inputRef.current?.focus()
        inputRef.current?.select()
    }, [focusRequest])

    // the search runs a moment after the typing stops
    React.useEffect(() => {
        const next = text.slice(0, 200)
        if (next === query) return
        const timer = setTimeout(() => setQuery(next), SEARCH_DELAY_MS)
        return () => clearTimeout(timer)
    }, [text, query])

    const searchQuery = useQuery({
        queryKey: ['session-file-search', sessionId, query, matchCase],
        queryFn: () => sessionFilesAPI.searchSessionFiles(sessionId as string, query, matchCase),
        enabled: Boolean(sessionId && isReady && query.trim()),
        staleTime: 15_000,
        refetchOnWindowFocus: false,
    })
    const groups = React.useMemo(
        () => groupByFile(searchQuery.data?.matches ?? []),
        [searchQuery.data]
    )
    const total = searchQuery.data?.matches.length ?? 0

    const toggleFile = (path: string) =>
        setFolded((prev) => {
            const next = new Set(prev)
            if (next.has(path)) next.delete(path)
            else next.add(path)
            return next
        })

    return (
        <div className="flex-1 min-h-0 flex flex-col">
            <div className="shrink-0 px-2 pb-2">
                <div className="flex items-center gap-1 rounded-md border border-[#2A2928] bg-[#141414] focus-within:border-[#3A3938] pr-1">
                    <input
                        ref={inputRef}
                        value={text}
                        placeholder="Search"
                        aria-label="Search in files"
                        maxLength={200}
                        onChange={(event) => setText(event.target.value.replace(/[\r\n]/g, ''))}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault()
                                setQuery(text.slice(0, 200))
                            }
                        }}
                        className="flex-1 min-w-0 bg-transparent px-2 py-1 text-[12.5px] text-[#EDEDEF] placeholder-[#6B6A69] outline-none"
                    />
                    <button
                        type="button"
                        aria-label="Match case"
                        title="Match case"
                        aria-pressed={matchCase}
                        onClick={() => setMatchCase((value) => !value)}
                        className={cn(
                            'shrink-0 flex items-center justify-center w-5 h-5 rounded text-[#8E8D8C] hover:text-white outline-none cursor-pointer',
                            matchCase && 'bg-[#2A3447] text-white'
                        )}
                    >
                        <CaseSensitive className="w-4 h-4" strokeWidth={1.75} />
                    </button>
                </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-1.5 pb-2 [scrollbar-width:thin]">
                {!query.trim() ? null : !isReady && !searchQuery.data ? (
                    <div className="px-2 text-[12.5px] text-[#8F8E8D]">
                        Resume the computer to search files
                    </div>
                ) : searchQuery.isLoading ? (
                    <div className="px-2 flex flex-col gap-2.5 pt-1" aria-busy="true">
                        {[70, 52, 64].map((width) => (
                            <Skeleton
                                key={width}
                                className="h-2.5 bg-white/[0.05] rounded"
                                style={{ width: `${width}%` }}
                            />
                        ))}
                    </div>
                ) : searchQuery.isError ? (
                    <div className="px-2 text-[12.5px] text-[#8F8E8D]">
                        {searchQuery.error instanceof Error && searchQuery.error.message
                            ? searchQuery.error.message
                            : 'Could not search the files.'}
                    </div>
                ) : total === 0 ? (
                    <div className="px-2 text-[12.5px] text-[#8F8E8D]">No results</div>
                ) : (
                    <>
                        <div className="px-2 pb-1.5 text-[11.5px] text-[#7B7A79]">
                            {searchQuery.data?.truncated ? `${total}+` : total}{' '}
                            {total === 1 ? 'result' : 'results'} in {groups.length}{' '}
                            {groups.length === 1 ? 'file' : 'files'}
                        </div>
                        {groups.map(({ path, rows }) => {
                            const isFolded = folded.has(path)
                            return (
                                <div key={path} data-testid="search-file">
                                    <button
                                        type="button"
                                        title={path}
                                        aria-expanded={!isFolded}
                                        onClick={() => toggleFile(path)}
                                        className="w-full flex items-center gap-1 pl-1 pr-2 h-[22px] rounded-md text-left text-[12.5px] text-[#D6D5D4] hover:bg-white/[0.04] outline-none cursor-pointer"
                                    >
                                        {isFolded ? (
                                            <ChevronRight className="w-3 h-3 shrink-0 opacity-70" />
                                        ) : (
                                            <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
                                        )}
                                        <FileIcon path={path} />
                                        <span className="shrink-0 ml-0.5">{nameOf(path)}</span>
                                        <span className="flex-1 min-w-0 truncate text-[11.5px] text-[#6B6A69]">
                                            {folderOf(path)}
                                        </span>
                                        <span className="shrink-0 min-w-[18px] px-1.5 rounded-full bg-[#262626] text-center text-[10.5px] tabular-nums text-[#B9B8B6]">
                                            {rows.length}
                                        </span>
                                    </button>
                                    {!isFolded &&
                                        rows.map((row) => {
                                            const [before, hit, after] = splitSearchPreview(row)
                                            return (
                                                <button
                                                    key={`${row.line}:${row.matchStart}`}
                                                    type="button"
                                                    title={`${path}:${row.line}`}
                                                    onClick={() => onOpenMatch(path, row.line)}
                                                    className="w-full flex items-center pl-[30px] pr-2 h-[22px] rounded-md text-left text-[12px] text-[#8E8D8C] hover:bg-white/[0.04] hover:text-[#D6D5D4] outline-none cursor-pointer"
                                                >
                                                    <span className="truncate whitespace-pre">
                                                        {before}
                                                        {hit && (
                                                            <mark className="bg-[rgba(232,192,138,0.22)] text-[#EDEDEF] rounded-[2px]">
                                                                {hit}
                                                            </mark>
                                                        )}
                                                        {after}
                                                    </span>
                                                </button>
                                            )
                                        })}
                                </div>
                            )
                        })}
                    </>
                )}
            </div>
        </div>
    )
}
