import { X } from 'lucide-react'
import React from 'react'

import { MetaDot } from './ListParts'
import { menuIconClass, menuRowClass, sessionMenuPanelClass, useMenuKeys } from './SessionMenu'

import { filtersLabel } from '@/features/sessions/lib/sessionsView'
import { BottomSheet, SheetHeader, SheetRow } from '@/shared/components/ui/BottomSheet'
import { Icons } from '@/shared/components/ui/Icons'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// the one sort and filter button of a list page. the Sessions and Pull requests pages
// share it (review picks M2, L1-a, C1-a, P1-a):
// - the button names what is on: "Archived · Last updated"
// - one list with no headings or lines, in the ⋯ menu look (13px rows, 215 wide):
//   Sort by opens a second list with the sorts, so the sorts do not read as filters;
//   then the filters (each row is on or off, they combine); then the rows that open a
//   second list (Repository, Tag). a list with no values is hidden
// - Clear filters at the end, only while a filter of the menu is on (like the Recent menu)
// - a second list with many values gets a search field
// - the menu stays open after a pick. phones get a bottom sheet with the same rows

export interface ViewMenuOption<T extends string = string> {
    value: T
    label: string
}

/** a filter row that is on or off */
export interface ViewMenuToggle {
    key: string
    label: string
    checked: boolean
    onToggle: () => void
}

/** a filter row that opens a second list with one value or Any */
export interface ViewMenuList {
    key: string
    label: string
    value: string | null
    options: ViewMenuOption[]
    onPick: (value: string | null) => void
}

interface ViewMenuProps<T extends string> {
    sorts: ViewMenuOption<T>[]
    sort: T
    onSort: (sort: T) => void
    toggles: ViewMenuToggle[]
    lists: ViewMenuList[]
    /** names of the filters that are on, in menu order. the button shows them first */
    activeFilters: string[]
    /** turns every filter of the menu off. leave out to have no Clear filters row */
    onClearFilters?: () => void
}

/** a second list: the sorts (no Any) or the values of a filter (Any first) */
interface SubList {
    key: string
    label: string
    value: string | null
    options: ViewMenuOption[]
    onPick: (value: string | null) => void
    hasAny: boolean
}

const SORT_KEY = 'sort'
const ANY = 'Any'
/** a second list with more values than this gets a search field */
const SEARCH_FROM = 8

const rowClass = cn(menuRowClass, 'justify-between')

/** one row with a check on the right when it is on */
const CheckRow: React.FC<{
    label: string
    checked: boolean
    onPick: () => void
    radio?: boolean
}> = ({ label, checked, onPick, radio }) => (
    <button
        type="button"
        role={radio ? 'menuitemradio' : 'menuitemcheckbox'}
        aria-checked={checked}
        onClick={onPick}
        className={rowClass}
    >
        <span className="truncate">{label}</span>
        {checked && <Icons.Check className="h-3.5 w-3.5 shrink-0 text-white" />}
    </button>
)

const sheetCheck = <Icons.Check className="h-4 w-4 shrink-0 text-white" aria-label="On" />

const valueLabel = (list: SubList) =>
    list.options.find((option) => option.value === list.value)?.label ?? list.value ?? ANY

/** the values of a second list, narrowed by its search field when it has one */
const useListSearch = (list: SubList | null) => {
    const [query, setQuery] = React.useState('')
    const listKey = list?.key ?? null
    // a new list starts with an empty search
    React.useEffect(() => setQuery(''), [listKey])
    const hasSearch = Boolean(list && list.options.length > SEARCH_FROM)
    const needle = query.trim().toLowerCase()
    const options = !list
        ? []
        : hasSearch && needle
          ? list.options.filter((option) => option.label.toLowerCase().includes(needle))
          : list.options
    return { query, setQuery, hasSearch, options, isSearching: Boolean(needle) }
}

export function ViewMenu<T extends string>({
    sorts,
    sort,
    onSort,
    toggles,
    lists,
    activeFilters,
    onClearFilters,
}: ViewMenuProps<T>) {
    const [isOpen, setIsOpen] = React.useState(false)
    const [openList, setOpenList] = React.useState<string | null>(null)
    const wrapRef = React.useRef<HTMLDivElement>(null)
    const menuRef = React.useRef<HTMLDivElement>(null)
    const triggerRef = React.useRef<HTMLButtonElement>(null)
    const isPhone = useIsPhone()

    const close = React.useCallback(() => {
        setIsOpen(false)
        setOpenList(null)
    }, [])

    // desktop: a click outside the button and its menu closes it
    React.useEffect(() => {
        if (!isOpen || isPhone) return
        const onMouseDown = (event: MouseEvent) => {
            if (!wrapRef.current?.contains(event.target as Node)) close()
        }
        document.addEventListener('mousedown', onMouseDown)
        return () => document.removeEventListener('mousedown', onMouseDown)
    }, [isOpen, isPhone, close])

    useMenuKeys(isOpen && !isPhone, menuRef, triggerRef, close)

    const sortList: SubList = {
        key: SORT_KEY,
        label: 'Sort by',
        value: sort,
        options: sorts,
        onPick: (value) => {
            if (value) onSort(value as T)
        },
        hasAny: false,
    }
    const filterLists: SubList[] = lists
        .filter((list) => list.options.length > 0)
        .map((list) => ({ ...list, hasAny: true }))
    const subLists = [sortList, ...filterLists]
    const activeList = subLists.find((list) => list.key === openList) ?? null
    const search = useListSearch(activeList)

    const filters = filtersLabel(activeFilters)
    const sortLabel = sorts.find((option) => option.value === sort)?.label ?? ''
    const canClear = Boolean(onClearFilters) && activeFilters.length > 0
    const clearFilters = () => {
        onClearFilters?.()
        setOpenList(null)
    }

    /** desktop: a row that opens its second list beside the menu */
    const listRow = (list: SubList) => {
        const isListOpen = openList === list.key
        return (
            <div key={list.key} className="relative">
                <button
                    type="button"
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={isListOpen}
                    onClick={() => setOpenList(isListOpen ? null : list.key)}
                    className={cn(rowClass, isListOpen && 'bg-[#2A2A2A] text-white')}
                >
                    <span className="flex-1 truncate">{list.label}</span>
                    <span className="max-w-[96px] truncate text-[12px] text-[#7B7A79]">
                        {valueLabel(list)}
                    </span>
                    <Icons.ChevronRight className="-mr-1 h-3 w-3 shrink-0 text-[#6B6A69]" />
                </button>
                {isListOpen && (
                    <div
                        role="menu"
                        aria-label={list.label}
                        className={cn(
                            sessionMenuPanelClass,
                            'absolute right-full top-[-5px] z-50 mr-2 max-h-[300px] w-[200px]'
                        )}
                    >
                        {search.hasSearch && (
                            <input
                                type="text"
                                value={search.query}
                                onChange={(e) => search.setQuery(e.target.value)}
                                placeholder={`Search ${list.label.toLowerCase()}`}
                                aria-label={`Search ${list.label.toLowerCase()}`}
                                autoFocus
                                className="mb-1 h-8 w-full shrink-0 rounded-md border border-[#2E2D2C] bg-[#181818] px-2.5 text-[13px] text-[#EDEDEF] placeholder:text-[#6B6A69] outline-none focus:border-[#5A5A5A]"
                            />
                        )}
                        <div className="flex flex-col overflow-y-auto no-scrollbar">
                            {list.hasAny && !search.isSearching && (
                                <CheckRow
                                    radio
                                    label={ANY}
                                    checked={!list.value}
                                    onPick={() => list.onPick(null)}
                                />
                            )}
                            {search.options.map((option) => (
                                <CheckRow
                                    key={option.value}
                                    radio
                                    label={option.label}
                                    checked={list.value === option.value}
                                    onPick={() => list.onPick(option.value)}
                                />
                            ))}
                            {search.isSearching && search.options.length === 0 && (
                                <div className="px-2.5 py-[5px] text-[13px] text-[#6B6A69]">
                                    No results
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>
        )
    }

    /** phones: a row that opens its second list as the next level of the sheet */
    const sheetListRow = (list: SubList) => (
        <SheetRow
            key={list.key}
            label={list.label}
            trailing={
                <span className="flex items-center gap-1.5 text-[13px] font-normal text-[#7B7A79]">
                    <span className="max-w-[40vw] truncate">{valueLabel(list)}</span>
                    <Icons.ChevronRight className="h-3.5 w-3.5 shrink-0" />
                </span>
            }
            onClick={() => setOpenList(list.key)}
        />
    )

    return (
        <div className="relative shrink-0" ref={wrapRef}>
            <button
                ref={triggerRef}
                type="button"
                aria-label="Sort and filter"
                aria-haspopup="menu"
                aria-expanded={isOpen}
                onClick={() => (isOpen ? close() : setIsOpen(true))}
                className={cn(
                    'flex items-center gap-1.5 sm:gap-2 rounded-lg border bg-[#202020] px-2.5 sm:px-4 py-1.5 font-sans text-[12px] sm:text-[13px] text-[#949494] hover:text-[#EDEDED] transition-colors cursor-pointer',
                    isOpen && !isPhone
                        ? 'border-[#3A3A3A] text-[#EDEDED]'
                        : 'border-[#282828] hover:border-[#3A3A3A]'
                )}
            >
                <span
                    className={cn(
                        'max-w-[52vw] truncate sm:max-w-none',
                        filters && 'text-[#EDEDED]'
                    )}
                >
                    {filters && (
                        <>
                            {filters} <MetaDot />{' '}
                        </>
                    )}
                    {sortLabel}
                </span>
                <Icons.ChevronDown
                    className={cn(
                        'h-3.5 w-3.5 shrink-0 text-[#7B7A79] transition-transform',
                        isOpen && !isPhone && 'rotate-180'
                    )}
                />
            </button>

            {isOpen && !isPhone && (
                <div
                    ref={menuRef}
                    role="menu"
                    aria-label="Sort and filter"
                    className={cn(
                        sessionMenuPanelClass,
                        'absolute right-0 top-full z-50 mt-2 origin-top-right'
                    )}
                >
                    {listRow(sortList)}
                    {toggles.map((toggle) => (
                        <CheckRow
                            key={toggle.key}
                            label={toggle.label}
                            checked={toggle.checked}
                            onPick={toggle.onToggle}
                        />
                    ))}
                    {filterLists.map(listRow)}
                    {canClear && (
                        <button
                            type="button"
                            role="menuitem"
                            onClick={clearFilters}
                            className={menuRowClass}
                        >
                            <X className={cn(menuIconClass, 'shrink-0 text-[#8E8D8C]')} />
                            <span className="truncate">Clear filters</span>
                        </button>
                    )}
                </div>
            )}

            {isPhone && (
                <BottomSheet
                    isOpen={isOpen}
                    onClose={close}
                    onBack={() => {
                        if (!openList) return false
                        setOpenList(null)
                        return true
                    }}
                    depth={openList ? 2 : 1}
                    ariaLabel="Sort and filter"
                    header={
                        activeList ? (
                            <SheetHeader
                                title={activeList.label}
                                onBack={() => setOpenList(null)}
                            />
                        ) : undefined
                    }
                >
                    {activeList ? (
                        <>
                            {search.hasSearch && (
                                <input
                                    type="text"
                                    value={search.query}
                                    onChange={(e) => search.setQuery(e.target.value)}
                                    placeholder={`Search ${activeList.label.toLowerCase()}`}
                                    aria-label={`Search ${activeList.label.toLowerCase()}`}
                                    className="mx-1 mb-1.5 h-10 rounded-[10px] border border-[#2E2D2C] bg-[#181818] px-3 text-[14px] text-[#EDEDEF] placeholder:text-[#6B6A69] outline-none"
                                />
                            )}
                            {activeList.hasAny && !search.isSearching && (
                                <SheetRow
                                    label={ANY}
                                    trailing={!activeList.value && sheetCheck}
                                    onClick={() => activeList.onPick(null)}
                                />
                            )}
                            {search.options.map((option) => (
                                <SheetRow
                                    key={option.value}
                                    label={option.label}
                                    trailing={activeList.value === option.value && sheetCheck}
                                    onClick={() => activeList.onPick(option.value)}
                                />
                            ))}
                            {search.isSearching && search.options.length === 0 && (
                                <div className="px-2.5 py-2.5 text-[14px] text-[#6B6A69]">
                                    No results
                                </div>
                            )}
                        </>
                    ) : (
                        <>
                            {sheetListRow(sortList)}
                            {toggles.map((toggle) => (
                                <SheetRow
                                    key={toggle.key}
                                    label={toggle.label}
                                    trailing={toggle.checked && sheetCheck}
                                    onClick={toggle.onToggle}
                                />
                            ))}
                            {filterLists.map(sheetListRow)}
                            {canClear && (
                                <SheetRow
                                    icon={<X className="h-4 w-4" />}
                                    label="Clear filters"
                                    onClick={clearFilters}
                                />
                            )}
                        </>
                    )}
                </BottomSheet>
            )}
        </div>
    )
}
