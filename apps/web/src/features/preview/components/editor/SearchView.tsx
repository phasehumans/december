import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, MoreHorizontal, ReplaceAll } from 'lucide-react'
import React from 'react'

import { FileIcon } from './FileIcon'
import { NO_SEARCH_FLAGS, SearchToggles, type SearchFlags } from './SearchToggles'

import { ModalActions } from '@/features/connections/components/ConnectionsUi'
import { sessionFilesAPI, type SessionFileSearchMatch } from '@/features/preview/api/sessionFiles'
import { folderOf, nameOf, splitSearchPreview } from '@/features/preview/lib/editorFiles'
import { Modal } from '@/shared/components/ui/Modal'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { cn } from '@/shared/lib/utils'

const boxClass =
    'flex items-center gap-1 rounded-md border border-[#2A2928] bg-[#141414] focus-within:border-[#3A3938] pr-1'
const inputClass =
    'flex-1 min-w-0 bg-transparent px-2 py-1 text-[12.5px] text-[#EDEDEF] placeholder-[#6B6A69] outline-none'
const smallButtonClass =
    'shrink-0 flex items-center justify-center w-5 h-5 rounded text-[#8E8D8C] hover:text-white hover:bg-white/[0.06] outline-none cursor-pointer disabled:opacity-40 disabled:cursor-default disabled:hover:bg-transparent'

/** what a search asks the machine for: the text, its flags and the globs */
interface SearchSpec extends SearchFlags {
    text: string
    include: string
    exclude: string
}

const EMPTY_SPEC: SearchSpec = { text: '', include: '', exclude: '', ...NO_SEARCH_FLAGS }

const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback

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
 * Search in files (I6, FL5-A): text (Aa match case, ab whole word, .* regex) in the files
 * of the session machine, grouped by file with a count, the match marked. A click opens
 * the file at that line. The chevron shows Replace (Replace all asks first); … shows the
 * files to include and exclude (comma separated globs).
 */
export const SearchView: React.FC<{
    sessionId?: string
    isReady: boolean
    /** a new id each time ⌘⇧F asks for the box, with the picked text to search for */
    focusRequest: { id: number; seed: string } | null
    onOpenMatch: (path: string, line: number) => void
    /** Replace all changed these files: open tabs read them again */
    onReplaced?: (paths: string[]) => void
}> = ({ sessionId, isReady, focusRequest, onOpenMatch, onReplaced }) => {
    const queryClient = useQueryClient()
    const inputRef = React.useRef<HTMLInputElement | null>(null)
    const [spec, setSpec] = React.useState<SearchSpec>(EMPTY_SPEC)
    const [query, setQuery] = React.useState<SearchSpec>(EMPTY_SPEC)
    const [replaceShown, setReplaceShown] = React.useState(false)
    const [replaceText, setReplaceText] = React.useState('')
    const [globsShown, setGlobsShown] = React.useState(false)
    const [folded, setFolded] = React.useState<Set<string>>(() => new Set())
    const [isAsking, setIsAsking] = React.useState(false)
    const [isReplacing, setIsReplacing] = React.useState(false)
    const [replaceError, setReplaceError] = React.useState<string | null>(null)
    const text = spec.text
    const setText = (value: string) => setSpec((prev) => ({ ...prev, text: value }))

    // a new session: nothing of the last search stays
    React.useEffect(() => {
        setSpec(EMPTY_SPEC)
        setQuery(EMPTY_SPEC)
        setFolded(new Set())
    }, [sessionId])

    React.useEffect(() => {
        if (!focusRequest) return
        if (focusRequest.seed) {
            setSpec((prev) => ({ ...prev, text: focusRequest.seed }))
            setQuery((prev) => ({ ...prev, text: focusRequest.seed }))
        }
        inputRef.current?.focus()
        inputRef.current?.select()
    }, [focusRequest])

    // the search runs a moment after the typing stops; a toggle runs it at once
    React.useEffect(() => {
        const next = { ...spec, text: spec.text.slice(0, 200) }
        if (JSON.stringify(next) === JSON.stringify(query)) return
        const onlyFlags =
            next.text === query.text &&
            next.include === query.include &&
            next.exclude === query.exclude
        const timer = setTimeout(() => setQuery(next), onlyFlags ? 0 : SEARCH_DELAY_MS)
        return () => clearTimeout(timer)
    }, [spec, query])

    const searchQuery = useQuery({
        queryKey: ['session-file-search', sessionId, query],
        queryFn: () =>
            sessionFilesAPI.searchSessionFiles(sessionId as string, query.text, {
                matchCase: query.matchCase,
                word: query.word,
                regex: query.regex,
                include: query.include,
                exclude: query.exclude,
            }),
        enabled: Boolean(sessionId && isReady && query.text.trim()),
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        retry: false,
    })
    const groups = React.useMemo(
        () => groupByFile(searchQuery.data?.matches ?? []),
        [searchQuery.data]
    )
    const total = searchQuery.data?.matches.length ?? 0
    const totalText = searchQuery.data?.truncated ? `${total}+` : String(total)

    const replaceAll = async () => {
        if (!sessionId) return
        setIsReplacing(true)
        setReplaceError(null)
        try {
            const result = await sessionFilesAPI.replaceInSessionFiles(sessionId, {
                query: query.text,
                replacement: replaceText,
                matchCase: query.matchCase,
                regex: query.regex,
                word: query.word,
                ...(query.include.trim() ? { include: query.include.trim() } : {}),
                ...(query.exclude.trim() ? { exclude: query.exclude.trim() } : {}),
            })
            setIsAsking(false)
            onReplaced?.(result.paths)
            void queryClient.invalidateQueries({ queryKey: ['session-file-search', sessionId] })
        } catch (error) {
            setReplaceError(errorText(error, 'Could not replace.'))
        } finally {
            setIsReplacing(false)
        }
    }

    const toggleFile = (path: string) =>
        setFolded((prev) => {
            const next = new Set(prev)
            if (next.has(path)) next.delete(path)
            else next.add(path)
            return next
        })

    return (
        <div className="flex-1 min-h-0 flex flex-col">
            <div className="shrink-0 pl-0.5 pr-2 pb-2 flex flex-col gap-1">
                <div className="flex items-center gap-0.5">
                    <button
                        type="button"
                        aria-label={replaceShown ? 'Hide replace' : 'Show replace'}
                        aria-expanded={replaceShown}
                        onClick={() => setReplaceShown((shown) => !shown)}
                        className={smallButtonClass}
                    >
                        {replaceShown ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                        )}
                    </button>
                    <div className={cn(boxClass, 'flex-1 min-w-0')}>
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
                                    setQuery({ ...spec, text: text.slice(0, 200) })
                                }
                            }}
                            className={inputClass}
                        />
                        <SearchToggles
                            flags={spec}
                            onChange={(flags) => setSpec((prev) => ({ ...prev, ...flags }))}
                        />
                    </div>
                </div>
                {replaceShown && (
                    <div className="flex items-center gap-0.5 pl-5">
                        <div className={cn(boxClass, 'flex-1 min-w-0')}>
                            <input
                                value={replaceText}
                                placeholder="Replace"
                                aria-label="Replace in files"
                                maxLength={1000}
                                onChange={(event) =>
                                    setReplaceText(event.target.value.replace(/[\r\n]/g, ''))
                                }
                                className={inputClass}
                            />
                        </div>
                        <button
                            type="button"
                            aria-label="Replace all"
                            title="Replace all"
                            disabled={!isReady || total === 0 || !query.text.trim()}
                            onClick={() => {
                                setReplaceError(null)
                                setIsAsking(true)
                            }}
                            className={smallButtonClass}
                        >
                            <ReplaceAll className="w-3.5 h-3.5" />
                        </button>
                    </div>
                )}
                <div className="flex justify-end">
                    <button
                        type="button"
                        aria-label={globsShown ? 'Hide files to include' : 'Files to include'}
                        aria-expanded={globsShown}
                        title="Files to include and exclude"
                        onClick={() => setGlobsShown((shown) => !shown)}
                        className={cn(smallButtonClass, 'h-4', globsShown && 'text-white')}
                    >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                    </button>
                </div>
                {globsShown && (
                    <div className="flex flex-col gap-1 pl-5">
                        <div className={boxClass}>
                            <input
                                value={spec.include}
                                placeholder="files to include"
                                aria-label="Files to include"
                                onChange={(event) =>
                                    setSpec((prev) => ({ ...prev, include: event.target.value }))
                                }
                                className={inputClass}
                            />
                        </div>
                        <div className={boxClass}>
                            <input
                                value={spec.exclude}
                                placeholder="files to exclude"
                                aria-label="Files to exclude"
                                onChange={(event) =>
                                    setSpec((prev) => ({ ...prev, exclude: event.target.value }))
                                }
                                className={inputClass}
                            />
                        </div>
                    </div>
                )}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-1.5 pb-2 [scrollbar-width:thin]">
                {!query.text.trim() ? null : !isReady && !searchQuery.data ? (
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
                            {totalText} {total === 1 ? 'result' : 'results'} in {groups.length}{' '}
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
            <Modal
                isOpen={isAsking}
                onClose={() => setIsAsking(false)}
                title={`Replace ${totalText} ${total === 1 ? 'match' : 'matches'} in ${groups.length} ${groups.length === 1 ? 'file' : 'files'}?`}
                description="You cannot undo this."
                variant="premium"
                showLogo={false}
                sheetOnPhone
            >
                <form
                    onSubmit={(event) => {
                        event.preventDefault()
                        if (!isReplacing) void replaceAll()
                    }}
                    className="flex flex-col gap-4"
                >
                    {replaceError && (
                        <div role="alert" className="text-[12.5px] text-[#F87171]">
                            {replaceError}
                        </div>
                    )}
                    <ModalActions
                        onCancel={() => setIsAsking(false)}
                        submitLabel="Replace all"
                        isPending={isReplacing}
                    />
                </form>
            </Modal>
        </div>
    )
}
