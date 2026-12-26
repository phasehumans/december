import { Check, ChevronLeft, MoreHorizontal, Search, Trash2, type LucideIcon } from 'lucide-react'
import React from 'react'
import { createPortal } from 'react-dom'

import { LOGOS, logoFill, type LogoKey } from '../lib/brandLogos'

import {
    listBoxClass,
    listHeaderClass,
    listRowsClass,
    pageTitleClass,
} from '@/features/profile/components/settingsStyles'
import { ListArt, ListEmptyState, type ListArtKind } from '@/features/sessions/components/ListParts'
import {
    MenuRow,
    menuIconClass,
    sessionMenuPanelClass,
    useMenuKeys,
} from '@/features/sessions/components/SessionMenu'
import { BottomSheet, SheetRow } from '@/shared/components/ui/BottomSheet'
import { Modal, ModalSheetContext } from '@/shared/components/ui/Modal'
import { Skeleton } from '@/shared/components/ui/Skeleton'
import { SlidingMark, useSlidingMark } from '@/shared/components/ui/SlidingMark'
import { Spinner } from '@/shared/components/ui/Spinner'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { apiErrorMessage } from '@/shared/lib/apiErrorMessage'
import { cssRect, viewportSize } from '@/shared/lib/pageZoom'
import { useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

// shared parts for the Connections page. every style here is copied from an existing
// screen (Secrets list and modal, Sessions filters, Notifications switch, delete account).

export const fieldLabelClass = 'text-[12px] font-medium text-[#8F8E8D]'
export const inputClass =
    'w-full bg-[#1a1a1a] border border-[#333231] rounded-lg px-3.5 py-2.5 text-white text-[13px] max-md:text-[16px] focus:outline-none focus:border-[#5A5A5A] transition-colors placeholder:text-[#7B7A79]'
export const textareaClass = cn(inputClass, 'font-mono resize-none leading-relaxed')
const ghostButtonClass =
    'bg-transparent text-white hover:bg-white/5 active:bg-white/5 transition-colors text-[13px] font-medium px-4 py-2 rounded-lg focus:outline-none disabled:opacity-50 cursor-pointer'
const whiteButtonClass =
    'btn-press bg-[#EDEDED] text-[#141414] hover:bg-white transition-colors text-[13px] font-medium px-4 py-2 rounded-lg focus:outline-none disabled:opacity-50 disabled:pointer-events-none flex items-center justify-center cursor-pointer whitespace-nowrap'

export const ListBox: React.FC<{ children: React.ReactNode; className?: string }> = ({
    children,
    className,
}) => <div className={cn(listBoxClass, className)}>{children}</div>

export const ListHeader: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className={cn('hidden md:flex items-center gap-3', listHeaderClass)}>{children}</div>
)

export const ListRows: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className={listRowsClass}>{children}</div>
)

export const ListRow: React.FC<{
    children: React.ReactNode
    onClick?: () => void
    dim?: boolean
    className?: string
}> = ({ children, onClick, dim, className }) => (
    <div
        role={onClick ? 'button' : undefined}
        tabIndex={onClick ? 0 : undefined}
        onClick={onClick}
        onKeyDown={(e) => {
            if (onClick && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault()
                onClick()
            }
        }}
        className={cn(
            'group flex items-center gap-3 px-3.5 md:px-4 py-3 text-[13px] min-w-0 transition-colors outline-none',
            onClick &&
                'cursor-pointer hover:bg-[#242424] active:bg-[#242424] focus-visible:bg-[#242424]',
            dim && 'opacity-50',
            className
        )}
    >
        {children}
    </div>
)

/** an empty list: an optional drawing (the same size as on the settings pages), the title, a button */
export const EmptyRow: React.FC<{
    children: React.ReactNode
    action?: React.ReactNode
    art?: ListArtKind
    /** a tab that is one list (Skills, MCPs): the same empty state as the Sessions page */
    page?: boolean
}> = ({ children, action, art, page }) =>
    // with a drawing, the row is marked data-list-empty, so the box around it shows no box
    // (see listBoxClass); a "could not load" row keeps its box
    page && art ? (
        <div data-list-empty>
            <ListEmptyState art={art} title={children}>
                {action}
            </ListEmptyState>
        </div>
    ) : (
        <div
            data-list-empty={art ? '' : undefined}
            className="flex flex-col items-center justify-center gap-3 text-center min-h-[220px] p-6"
        >
            {art && (
                <div className="h-[105px] w-[120px] text-[#8A8987]">
                    <ListArt kind={art} strokePx={2.2} widthPx={120} />
                </div>
            )}
            <h3 className="text-[14px] font-medium text-[#D6D5C9] text-balance">{children}</h3>
            {action}
        </div>
    )

/**
 * E5: the toolbar of a list (the search box and its button) while the list loads: grey
 * blocks of the final height, so the list does not move down when the toolbar comes in
 */
export const ToolbarSkeleton: React.FC = () => (
    <div aria-hidden="true" data-testid="toolbar-skeleton" className="flex items-center gap-2">
        <Skeleton className="h-[33.5px] flex-1 max-w-full md:flex-none md:w-[320px] rounded-lg bg-white/[0.03]" />
        <span className="hidden md:block flex-1" />
        <Skeleton className="h-[31.5px] w-[88px] rounded-lg bg-white/[0.04] shrink-0" />
    </div>
)

/** rows that stand in for a list while it loads, like the Apps tab */
export const ListSkeleton: React.FC = () => (
    <ListRows>
        {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 px-3.5 md:px-4 py-3">
                <Skeleton className="h-3 w-32 rounded bg-white/[0.04]" />
            </div>
        ))}
    </ListRows>
)

/** facts box on a detail page: label on the left, value on the right */
export const FactsBox: React.FC<{ rows: { label: string; value: React.ReactNode }[] }> = ({
    rows,
}) => (
    <ListBox>
        <ListRows>
            {rows.map((row) => (
                <div key={row.label} className="flex items-center gap-3 px-3.5 md:px-4 py-3">
                    <span className="w-[120px] shrink-0 text-[12.5px] text-[#7B7A79]">
                        {row.label}
                    </span>
                    <span className="min-w-0 truncate text-[13px] text-[#D6D5C9]">{row.value}</span>
                </div>
            ))}
        </ListRows>
    </ListBox>
)

export const Switch: React.FC<{
    checked: boolean
    onChange: (checked: boolean) => void
    label: string
    disabled?: boolean
    disabledReason?: string
    /** sm: a 16px tall switch for dense rows */
    size?: 'sm'
}> = ({ checked, onChange, label, disabled, disabledReason, size }) => {
    const button = (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            disabled={disabled}
            onClick={(e) => {
                e.stopPropagation()
                onChange(!checked)
            }}
            className={cn(
                'relative tap-area inline-flex shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:cursor-default disabled:opacity-50',
                // the tap area on a touch screen is 36px tall (A8): --tap counts from inside the border
                size === 'sm' ? 'h-4 w-7 [--tap:12px]' : 'h-5 w-9 [--tap:10px]',
                // off: a grey track with a light knob, so it does not disappear in a dark box
                checked ? 'bg-[#87B2F4]' : 'bg-[#333231]'
            )}
        >
            <span
                className={cn(
                    'pointer-events-none inline-block transform rounded-full shadow ring-0 transition duration-200 ease-in-out',
                    size === 'sm' ? 'h-3 w-3' : 'h-4 w-4',
                    checked
                        ? cn(size === 'sm' ? 'translate-x-3' : 'translate-x-4', 'bg-[#100E12]')
                        : 'translate-x-0 bg-[#A3A2A0]'
                )}
            />
        </button>
    )
    if (disabled && disabledReason) {
        return (
            <Tooltip position="top" align="end" content={disabledReason}>
                {button}
            </Tooltip>
        )
    }
    return button
}

export type PillTone = 'ok' | 'warn' | 'err' | 'muted'

/** a status word in its colour, as plain text: no border and no fill (G2-A) */
export const Pill: React.FC<{ tone?: PillTone; children: React.ReactNode }> = ({
    tone = 'muted',
    children,
}) => (
    <span
        className={cn(
            'inline-flex items-center text-[12.5px] whitespace-nowrap shrink-0',
            // one status palette (C3): "Connected" reads as the quiet grey, amber and red only
            // for what needs a look
            (tone === 'ok' || tone === 'muted') && 'text-[#8F8E8D]',
            tone === 'warn' && 'text-[#E5B567]',
            tone === 'err' && 'text-[#F87171]'
        )}
    >
        {children}
    </span>
)

export const SoonPill: React.FC = () => (
    <span className="text-[10px] font-medium text-[#8F8E8D] border border-[#383735] rounded-full px-1.5 leading-4 shrink-0">
        Soon
    </span>
)

/** marks a part that runs on sample values: there is no server behind it yet */
export const DemoPill: React.FC = () => (
    <span className="text-[10px] font-medium text-[#8F8E8D] border border-[#383735] rounded-full px-1.5 leading-4 shrink-0">
        Demo
    </span>
)

/** an official logo from brandLogos, in its brand colour (or light grey when that is too dark) */
export const BrandLogo: React.FC<{ logo: LogoKey; className?: string }> = ({ logo, className }) => {
    const art = LOGOS[logo]
    switch (art.kind) {
        case 'path':
            return (
                <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
                    <path fill={logoFill(art.hex)} d={art.d} />
                </svg>
            )
        case 'paths':
            return (
                <svg viewBox={art.viewBox} fill="none" aria-hidden="true" className={className}>
                    {art.paths.map((path) => (
                        <path key={path.d.slice(0, 24)} fill={path.fill} d={path.d} />
                    ))}
                </svg>
            )
        case 'strokes':
            return (
                <svg viewBox={art.viewBox} fill="none" aria-hidden="true" className={className}>
                    {art.strokes.map((d) => (
                        <path
                            key={d.slice(0, 24)}
                            d={d}
                            stroke={logoFill(art.hex)}
                            strokeWidth={art.strokeWidth}
                            strokeLinecap="round"
                        />
                    ))}
                </svg>
            )
        case 'image':
            return (
                <img
                    src={art.src}
                    alt=""
                    aria-hidden="true"
                    className={cn(className, 'rounded-[3px]')}
                />
            )
        case 'icon':
            return (
                <art.icon
                    aria-hidden="true"
                    color={art.hex}
                    strokeWidth={1.75}
                    className={className}
                />
            )
        default:
            return null
    }
}

/** the dark tile in front of a plugin, MCP or account: its logo, or its first letter */
export const LogoTile: React.FC<{ logo?: LogoKey; name: string; large?: boolean }> = ({
    logo,
    name,
    large,
}) => (
    <div
        data-logo={logo ?? 'letter'}
        className={cn(
            'bg-[#191919] border border-[#383736] flex items-center justify-center shrink-0',
            large ? 'w-9 h-9 rounded-[10px]' : 'w-7 h-7 rounded-lg'
        )}
    >
        {logo ? (
            <BrandLogo logo={logo} className={large ? 'w-[22px] h-[22px]' : 'w-[18px] h-[18px]'} />
        ) : (
            <span className="text-[12px] font-medium text-[#8F8E8D] uppercase">
                {name.charAt(0)}
            </span>
        )}
    </div>
)

export const SearchInput: React.FC<{
    value: string
    onChange: (value: string) => void
    placeholder: string
}> = ({ value, onChange, placeholder }) => (
    <div className="relative flex-1 max-w-full md:flex-none md:w-[320px]">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#7B7A79]" />
        <input
            type="text"
            aria-label={placeholder}
            placeholder={placeholder}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 bg-[#1F1F1F] border border-[#2A2A2A] rounded-lg text-[13px] text-[#D6D5C9] placeholder-[#7B7A79] focus:outline-none focus:border-[#5A5A5A] transition-colors"
        />
    </div>
)

/** the white add button beside a search, on every width (U2-A, Q2-B) */
export const PrimaryButton: React.FC<{
    onClick: () => void
    children: React.ReactNode
    trailing?: React.ReactNode
}> = ({ onClick, children, trailing }) => {
    // A18: the main button of a phone sheet is 40px tall, in every sheet
    const inSheet = React.useContext(ModalSheetContext)
    return (
        <button
            type="button"
            onClick={onClick}
            className={cn(
                'btn-press flex px-4 py-1.5 rounded-lg bg-[#EDEDED] text-[#141414] hover:bg-white text-[13px] font-medium transition-colors items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0',
                inSheet && 'h-10'
            )}
        >
            <span>{children}</span>
            {trailing}
        </button>
    )
}

export const SecondaryButton: React.FC<{
    onClick?: () => void
    children: React.ReactNode
    disabled?: boolean
    small?: boolean
    className?: string
}> = ({ onClick, children, disabled, small, className }) => (
    <button
        type="button"
        onClick={(e) => {
            e.stopPropagation()
            onClick?.()
        }}
        disabled={disabled}
        className={cn(
            // the outline button of the settings rows (outlineButtonClass): one look for every
            // small button, 28px tall on desktop
            'btn-press rounded-lg border border-[#383736] hover:bg-[#242323] font-medium text-[#D6D5C9] transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-default disabled:hover:bg-transparent',
            small
                ? 'px-2.5 py-1 text-[12px] md:px-3 md:text-[12.5px] md:leading-[18px]'
                : 'px-3.5 py-1.5 text-[12.5px] md:px-3 md:py-1 md:leading-[18px]',
            className
        )}
    >
        {children}
    </button>
)

// the shared spinner (K3), kept here so the connections imports stay the same
export { Spinner }

/** short confirmation next to a control, like "Copied" on Secrets: a white check (Q1-A) */
export const DoneHint: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <span className="flex items-center gap-1 text-[12.5px] font-medium text-[#EDEDED] whitespace-nowrap">
        <Check className="w-3.5 h-3.5" />
        {children}
    </span>
)

/** shows a hint for 2 seconds after `trigger` changes to a new non-zero value */
export const useFlash = (): [boolean, () => void] => {
    const [visible, setVisible] = React.useState(false)
    const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    React.useEffect(
        () => () => {
            if (timer.current) clearTimeout(timer.current)
        },
        []
    )
    const flash = React.useCallback(() => {
        if (timer.current) clearTimeout(timer.current)
        setVisible(true)
        timer.current = setTimeout(() => setVisible(false), 2000)
    }, [])
    return [visible, flash]
}

/** shows a short text for 2 seconds, such as "Updated" beside the thing it is about (E9) */
export const useFlashText = <T,>(): [T | null, (value: T) => void] => {
    const [value, setValue] = React.useState<T | null>(null)
    const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    React.useEffect(
        () => () => {
            if (timer.current) clearTimeout(timer.current)
        },
        []
    )
    const flash = React.useCallback((next: T) => {
        if (timer.current) clearTimeout(timer.current)
        setValue(next)
        timer.current = setTimeout(() => setValue(null), 2000)
    }, [])
    return [value, flash]
}

export interface MenuItem {
    label: string
    onClick: () => void
    /** the grey icon at the start of the row. a danger row without one gets the bin */
    icon?: LucideIcon
    danger?: boolean
    hidden?: boolean
    /** the picked one of a choice in the menu: a check mark shows beside it */
    checked?: boolean
}

const ROW_HEIGHT = 28

/**
 * the one row menu of the settings and connections pages, in the look of the Recent menu in
 * the sidebar: the same panel, 13px rows with a grey 16px icon and red delete rows, the same
 * keys. desktop: drawn over the page (a list box clips its rows), under the button or above
 * it when the space below is short. phones: the same rows in a bottom sheet.
 */
const RowMenu: React.FC<{
    items: MenuItem[]
    label: string
    /** the button that opens the menu, given its click handler */
    trigger: (toggle: (event?: React.MouseEvent) => void, isOpen: boolean) => React.ReactNode
}> = ({ items, label, trigger }) => {
    const isPhone = useIsPhone()
    const [open, setOpen] = React.useState(false)
    const [position, setPosition] = React.useState<React.CSSProperties>({})
    const anchorRef = React.useRef<HTMLSpanElement>(null)
    const buttonRef = React.useRef<HTMLElement | null>(null)
    const menuRef = React.useRef<HTMLDivElement>(null)
    const visible = items.filter((item) => !item.hidden)
    const count = visible.length

    const close = React.useCallback(() => setOpen(false), [])

    const place = React.useCallback(() => {
        if (!anchorRef.current) return
        const rect = cssRect(anchorRef.current)
        const viewport = viewportSize()
        const menuHeight = count * ROW_HEIGHT + 10
        const below = viewport.height - rect.bottom
        const openUp = below < menuHeight + 12 && rect.top > below
        setPosition({
            right: Math.max(8, viewport.width - rect.right),
            ...(openUp ? { bottom: viewport.height - rect.top + 4 } : { top: rect.bottom + 4 }),
        })
    }, [count])

    React.useLayoutEffect(() => {
        if (open && !isPhone) place()
    }, [open, isPhone, place])

    useMenuKeys(open && !isPhone, menuRef, buttonRef, close)

    React.useEffect(() => {
        if (!open || isPhone) return
        const onDown = (event: MouseEvent | TouchEvent) => {
            const target = event.target as Node
            if (menuRef.current?.contains(target) || anchorRef.current?.contains(target)) return
            setOpen(false)
        }
        // the page scrolls under the menu: close it rather than float away
        const onScroll = (event: Event) => {
            if (menuRef.current?.contains(event.target as Node)) return
            setOpen(false)
        }
        document.addEventListener('mousedown', onDown)
        document.addEventListener('touchstart', onDown)
        window.addEventListener('scroll', onScroll, true)
        window.addEventListener('resize', place)
        return () => {
            document.removeEventListener('mousedown', onDown)
            document.removeEventListener('touchstart', onDown)
            window.removeEventListener('scroll', onScroll, true)
            window.removeEventListener('resize', place)
        }
    }, [open, isPhone, place])

    if (count === 0) return null

    const toggle = (event?: React.MouseEvent) => {
        event?.stopPropagation()
        buttonRef.current = anchorRef.current?.querySelector('button') ?? null
        setOpen((v) => !v)
    }
    const pick = (item: MenuItem) => {
        setOpen(false)
        item.onClick()
    }
    const iconOf = (item: MenuItem) => {
        const Icon = item.icon ?? (item.danger ? Trash2 : null)
        return Icon ? <Icon className={menuIconClass} /> : null
    }

    return (
        // clicks inside the menu or the sheet never reach the row under it
        <span
            ref={anchorRef}
            className="relative inline-flex shrink-0"
            onClick={(e) => e.stopPropagation()}
        >
            {trigger(toggle, open)}
            {open &&
                !isPhone &&
                createPortal(
                    <div
                        ref={menuRef}
                        role="menu"
                        aria-label={label}
                        style={position}
                        onClick={(e) => e.stopPropagation()}
                        className={cn(sessionMenuPanelClass, 'fixed z-[10001] animate-popover-in')}
                    >
                        {visible.map((item) => (
                            <MenuRow
                                key={item.label}
                                row={{
                                    id: item.label,
                                    label: item.label,
                                    icon: iconOf(item),
                                    tone: item.danger ? 'danger' : undefined,
                                    checked: item.checked,
                                    onClick: (event) => {
                                        event?.stopPropagation()
                                        pick(item)
                                    },
                                }}
                            />
                        ))}
                    </div>,
                    document.body
                )}
            {isPhone && (
                <BottomSheet isOpen={open} onClose={close} ariaLabel={label}>
                    {visible.map((item) => (
                        <SheetRow
                            key={item.label}
                            icon={iconOf(item)}
                            label={item.label}
                            danger={item.danger}
                            trailing={
                                item.checked ? (
                                    <Check className="h-4 w-4 shrink-0 text-white" />
                                ) : undefined
                            }
                            onClick={() => pick(item)}
                        />
                    ))}
                </BottomSheet>
            )}
        </span>
    )
}

/** ⋯ button with a small menu, like the Recent row menu. every row has one (CN1) */
export const MoreMenu: React.FC<{ items: MenuItem[]; label: string }> = ({ items, label }) => (
    <RowMenu
        items={items}
        label={label}
        trigger={(toggle, isOpen) => (
            <button
                type="button"
                aria-label={label}
                aria-haspopup="menu"
                aria-expanded={isOpen}
                onClick={toggle}
                className={cn(
                    'p-1 rounded text-[#7B7A79] hover:text-white hover:bg-white/10 active:bg-white/10 transition-colors cursor-pointer flex items-center justify-center',
                    isOpen && 'text-white bg-white/10'
                )}
            >
                <MoreHorizontal className="w-4 h-4" />
            </button>
        )}
    />
)

/** phones: one white "+ Add" that opens a small menu of what to add (CN2-A) */
export const AddMenuButton: React.FC<{
    items: MenuItem[]
    /** the button text, "Add" by default ("Add MCP" opens a menu too, MC3-A) */
    label?: string
    trailing?: React.ReactNode
}> = ({ items, label = 'Add', trailing }) => (
    <RowMenu
        items={items}
        label={label}
        trigger={(toggle) => (
            <PrimaryButton onClick={toggle} trailing={trailing}>
                {label}
            </PrimaryButton>
        )}
    />
)

/** choice buttons, same as the All / Running filter on Sessions */
export function ChoiceGroup<T extends string>({
    options,
    value,
    onChange,
    label,
    disabled,
    fill,
}: {
    options: { value: T; label: React.ReactNode }[]
    value: T
    onChange: (value: T) => void
    label: string
    disabled?: boolean
    /** phones: the choices fill the width in equal parts (U3-A) */
    fill?: boolean
}) {
    const boxRef = React.useRef<HTMLDivElement>(null)
    // a narrow screen cuts the last choices off: keep the chosen one in view (a link to
    // /connections/memory on a phone opens with Memory past the edge)
    React.useEffect(() => {
        const box = boxRef.current
        const chosen = box?.querySelector<HTMLElement>('[aria-checked="true"]')
        if (!box || !chosen) return
        // scrollLeft is in CSS pixels, so the rects are too
        const boxRect = cssRect(box)
        const chosenRect = cssRect(chosen)
        if (chosenRect.right > boxRect.right) box.scrollLeft += chosenRect.right - boxRect.right
        else if (chosenRect.left < boxRect.left) box.scrollLeft -= boxRect.left - chosenRect.left
    }, [value])
    // A5: the grey mark slides to the chosen choice
    const mark = useSlidingMark(boxRef)
    return (
        <div
            ref={boxRef}
            role="radiogroup"
            aria-label={label}
            className={cn(
                'relative inline-flex items-center gap-1 bg-[#1a1a1a] p-0.5 rounded-lg border border-[#282828] self-start max-w-full overflow-x-auto no-scrollbar [scrollbar-width:none]',
                fill && 'flex w-full md:inline-flex md:w-auto'
            )}
        >
            <SlidingMark
                {...mark}
                className={cn('rounded-md bg-[#282828] shadow-sm', disabled && 'opacity-50')}
            />
            {options.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={value === option.value}
                    data-mark-on={value === option.value ? '' : undefined}
                    disabled={disabled}
                    onClick={() => onChange(option.value)}
                    className={cn(
                        'relative px-2.5 py-1 text-[12px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-default',
                        fill && 'flex-1 md:flex-initial',
                        value === option.value
                            ? cn('text-white', !mark.mark && 'bg-[#282828] shadow-sm')
                            : 'text-[#8F8E8D] hover:text-[#D6D5C9]'
                    )}
                >
                    {option.label}
                </button>
            ))}
        </div>
    )
}

export const BackLink: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
    <button
        type="button"
        onClick={onClick}
        className="hidden md:flex items-center self-start text-[#7B7A79] hover:text-[#D6D5D4] hover:bg-[#191919] active:bg-[#191919] px-2 py-1 -ml-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer"
    >
        <ChevronLeft className="w-4 h-4 mr-1.5" />
        {label}
    </button>
)

export const DetailHeader: React.FC<{
    title: React.ReactNode
    logo?: React.ReactNode
    children?: React.ReactNode
    mono?: boolean
}> = ({ title, logo, children, mono }) => (
    <div className="flex flex-wrap items-center gap-3 mt-1 md:mt-4 mb-5">
        {logo}
        <h1
            className={cn(
                // the one page title of the settings pages (M3, Q8-A)
                pageTitleClass,
                'mb-0 truncate min-w-0',
                mono && 'font-mono tracking-normal'
            )}
        >
            {title}
        </h1>
        {children}
    </div>
)

export const SectionTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <span className="text-[13px] font-medium text-[#D6D5C9]">{children}</span>
)

export const FormError: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
    children ? (
        <p role="alert" className="text-[12.5px] text-[#F87171]">
            {children}
        </p>
    ) : null

export const ModalActions: React.FC<{
    onCancel: () => void
    submitLabel: React.ReactNode
    submitDisabled?: boolean
    leading?: React.ReactNode
    danger?: boolean
    isPending?: boolean
}> = ({ onCancel, submitLabel, submitDisabled, leading, danger, isPending }) => {
    const inSheet = React.useContext(ModalSheetContext)
    const submitClass = danger
        ? 'btn-press bg-[#DC4A4A] text-white hover:bg-[#E85C5C] transition-colors text-[13px] font-medium px-4 py-2 rounded-lg focus:outline-none disabled:opacity-50 cursor-pointer whitespace-nowrap flex items-center justify-center'
        : cn(whiteButtonClass, 'min-w-[100px]')

    // phones: the dialog is a bottom sheet. one full-width button, back and drag close it
    if (inSheet) {
        return (
            <div className="mt-1 flex flex-col gap-2.5">
                <button
                    type="submit"
                    disabled={submitDisabled || isPending}
                    // A18: 40px, the height of the main button in every sheet
                    className={cn(submitClass, 'w-full h-10')}
                >
                    {isPending ? <Spinner dark={!danger} /> : submitLabel}
                </button>
                {leading && <div className="flex justify-center">{leading}</div>}
            </div>
        )
    }

    return (
        <div className="mt-1 flex items-center justify-end gap-2.5 flex-wrap">
            {leading}
            {leading && <span className="flex-1" />}
            <button type="button" onClick={onCancel} className={ghostButtonClass}>
                Cancel
            </button>
            <button type="submit" disabled={submitDisabled || isPending} className={submitClass}>
                {isPending ? <Spinner dark={!danger} /> : submitLabel}
            </button>
        </div>
    )
}

export const WhiteButton: React.FC<{
    onClick?: () => void
    children: React.ReactNode
    disabled?: boolean
    type?: 'button' | 'submit'
    /** the spinner takes the place of the words and the button keeps its width (E2) */
    isPending?: boolean
}> = ({ onClick, children, disabled, type, isPending }) => (
    <button
        type={type === 'submit' ? 'submit' : 'button'}
        onClick={onClick}
        disabled={disabled || isPending}
        aria-busy={isPending || undefined}
        className={cn(whiteButtonClass, isPending && 'relative')}
    >
        {isPending ? (
            <>
                <span className="invisible">{children}</span>
                <span className="absolute inset-0 flex items-center justify-center">
                    <Spinner dark />
                </span>
            </>
        ) : (
            children
        )}
    </button>
)

export const GhostButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({
    onClick,
    children,
}) => (
    <button type="button" onClick={onClick} className={ghostButtonClass}>
        {children}
    </button>
)

/**
 * small confirm, same look as the delete account modal. when `onConfirm` gives a promise the
 * dialog waits for it (E8), the way the Secrets and keys dialogs do: a spinner in the button,
 * closed when the server said yes, the reason above the buttons when it said no. with no
 * promise the caller closes the dialog
 */
export const ConfirmModal: React.FC<{
    isOpen: boolean
    title: string
    body?: React.ReactNode
    confirmLabel: string
    onConfirm: () => void | Promise<unknown>
    onClose: () => void
    /** what a failed promise says when the server gave no words */
    errorFallback?: string
}> = ({ isOpen, title, body, confirmLabel, onConfirm, onClose, errorFallback }) => {
    const [isPending, setIsPending] = React.useState(false)
    const [error, setError] = React.useState<string | null>(null)

    // a dialog that opens again starts with no old error
    React.useEffect(() => {
        if (isOpen) setError(null)
    }, [isOpen])

    const close = () => {
        if (!isPending) onClose()
    }

    const confirm = async () => {
        if (isPending) return
        const result = onConfirm()
        if (!(result instanceof Promise)) return
        setError(null)
        setIsPending(true)
        try {
            await result
            onClose()
        } catch (failure) {
            setError(apiErrorMessage(failure, errorFallback ?? 'Could not do this. Try again.'))
        } finally {
            setIsPending(false)
        }
    }

    return (
        <Modal
            isOpen={isOpen}
            onClose={close}
            title={title}
            variant="premium"
            showLogo={false}
            sheetOnPhone
        >
            <form
                onSubmit={(e) => {
                    // the modal is portaled, so stop the submit reaching a form behind it
                    e.preventDefault()
                    e.stopPropagation()
                    void confirm()
                }}
                className="flex flex-col gap-4"
            >
                {body && <p className="text-[13px] text-[#8F8E8D] leading-relaxed">{body}</p>}
                <FormError>{error}</FormError>
                <ModalActions
                    onCancel={close}
                    submitLabel={confirmLabel}
                    isPending={isPending}
                    danger
                />
            </form>
        </Modal>
    )
}

/** filters a list by name, case-insensitive */
export const matchesQuery = (query: string, ...fields: (string | undefined)[]) => {
    const q = query.trim().toLowerCase()
    if (!q) return true
    return fields.some((f) => f?.toLowerCase().includes(q))
}

export const formatShortDate = (iso: string) => {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return ''
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
