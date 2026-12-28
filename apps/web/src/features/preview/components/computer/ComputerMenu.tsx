import {
    ArrowUpRight,
    Camera,
    Check,
    ChevronLeft,
    ChevronRight,
    MoreHorizontal,
    Scan,
} from 'lucide-react'
import React from 'react'

import type { ScreenDownload } from '@/features/preview/api/screen'

import {
    menuRowClass,
    sessionMenuPanelClass,
    useMenuKeys,
} from '@/features/sessions/components/SessionMenu'
import { BottomSheet, SheetHeader, SheetRow } from '@/shared/components/ui/BottomSheet'
import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
import { Tooltip } from '@/shared/components/ui/Tooltip'
import { formatSize } from '@/shared/lib/format'
import { cn } from '@/shared/lib/utils'

/** one row of the Computer ⋯ menu (DT12-A) */
export interface ComputerMenuRow {
    id: string
    label: string
    onClick?: () => void
    /** a link opens in a new tab */
    href?: string
    /** a check at the right (the screen size in use) */
    checked?: boolean
    /** opens the Downloads list in the menu */
    opensDownloads?: boolean
    /** opens a level of its own rows (⋯ > Screen size) */
    children?: ComputerMenuRow[]
    /** greyed, does nothing (G4: an app port that does not listen now) */
    disabled?: boolean
    /** the first click shows these words and keeps the menu open; the second one runs it */
    confirmLabel?: string
    /** an icon button that is on (Select area): a second click turns it off */
    pressed?: boolean
}

/** the one size format of the app; an unknown size shows nothing */
const fileSize = (bytes: number) => (Number.isFinite(bytes) && bytes >= 0 ? formatSize(bytes) : '')

interface DownloadsState {
    files: ScreenDownload[] | null
    error: string | null
}

const useDownloads = (load: () => Promise<ScreenDownload[]>) => {
    const [state, setState] = React.useState<DownloadsState>({ files: null, error: null })
    const open = React.useCallback(() => {
        setState({ files: null, error: null })
        load()
            .then((files) => setState({ files, error: null }))
            .catch((error: unknown) =>
                setState({
                    files: [],
                    error: error instanceof Error ? error.message : 'Could not read Downloads',
                })
            )
    }, [load])
    return { state, open }
}

const DownloadsList: React.FC<{
    state: DownloadsState
    downloadUrl: (name: string) => string
    onDone: () => void
}> = ({ state, downloadUrl, onDone }) => {
    if (state.error) {
        return <div className="px-2.5 py-1.5 text-[12.5px] text-[#F87171]">{state.error}</div>
    }
    if (!state.files) {
        return <div className="px-2.5 py-1.5 text-[12.5px] text-[#8E8D8C]">Loading…</div>
    }
    if (state.files.length === 0) {
        return <div className="px-2.5 py-1.5 text-[12.5px] text-[#8E8D8C]">No downloads</div>
    }
    return (
        <div
            data-testid="computer-downloads"
            className="max-h-[240px] overflow-y-auto chat-scrollbar"
        >
            {state.files.map((file) => (
                <div
                    key={file.name}
                    className="flex items-center gap-2 pl-2.5 pr-1.5 py-[3px] text-[13px] text-[#EDEDEF]"
                >
                    <span className="min-w-0 flex-1 truncate" title={file.name}>
                        {file.name}
                    </span>
                    <span className="shrink-0 text-[11.5px] text-[#8E8D8C]">
                        {fileSize(file.sizeBytes)}
                    </span>
                    <a
                        role="menuitem"
                        href={downloadUrl(file.name)}
                        download={file.name}
                        onClick={onDone}
                        className="btn-press shrink-0 rounded-md border border-[#383736] px-2 py-0.5 text-[12px] font-medium text-[#D6D5D4] hover:bg-[#2A2A2A] outline-none focus-visible:bg-[#2A2A2A]"
                    >
                        Download
                    </a>
                </div>
            ))}
        </div>
    )
}

const QUICK_ICONS: Record<string, typeof Camera> = { select: Scan, screenshot: Camera }

/** Select area and Save screenshot: icon buttons beside ⋯ in the bar on a wide screen */
export const ComputerQuickButton: React.FC<{ row: ComputerMenuRow }> = ({ row }) => {
    const Icon = QUICK_ICONS[row.id] ?? Camera
    return (
        <Tooltip content={row.label} position="bottom" usePortal>
            <button
                type="button"
                aria-label={row.label}
                aria-pressed={row.pressed}
                data-testid={`computer-quick-${row.id}`}
                onClick={row.onClick}
                className={cn(
                    iconButtonClass,
                    'w-6 h-6 text-[#8E8D8C] hover:text-white outline-none focus-visible:bg-white/[0.06]',
                    row.pressed && 'bg-[#262626] text-white'
                )}
            >
                <Icon className="h-3.5 w-3.5" />
            </button>
        </Tooltip>
    )
}

export const ComputerMenu: React.FC<{
    groups: ComputerMenuRow[][]
    loadDownloads: () => Promise<ScreenDownload[]>
    downloadUrl: (name: string) => string
    isPhone: boolean
    /** MB3-B: in the bar at the bottom of the sideways view the menu opens upwards */
    placement?: 'down' | 'up'
    /** MB3-B: the sideways bar stays while its menu is open */
    onOpenChange?: (isOpen: boolean) => void
}> = ({ groups, loadDownloads, downloadUrl, isPhone, placement = 'down', onOpenChange }) => {
    const [isOpen, setIsOpen] = React.useState(false)
    const onOpenChangeRef = React.useRef(onOpenChange)
    React.useEffect(() => {
        onOpenChangeRef.current = onOpenChange
    }, [onOpenChange])
    React.useEffect(() => {
        onOpenChangeRef.current?.(isOpen)
    }, [isOpen])
    // main, downloads, or the id of a row with its own rows
    const [level, setLevel] = React.useState<string>('main')
    // the row whose confirm words show (DV2-B Keep logins)
    const [armed, setArmed] = React.useState<string | null>(null)
    const menuRef = React.useRef<HTMLDivElement | null>(null)
    const triggerRef = React.useRef<HTMLButtonElement | null>(null)
    const downloads = useDownloads(loadDownloads)
    const close = React.useCallback(() => {
        setIsOpen(false)
        setLevel('main')
        setArmed(null)
    }, [])

    React.useEffect(() => {
        if (!isOpen || isPhone) return
        const onDown = (event: MouseEvent) => {
            const target = event.target as Node
            if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) close()
        }
        document.addEventListener('mousedown', onDown)
        // MB3-B: a touch on the screen makes no mousedown (noVNC takes the touch), so the
        // sideways view's menu also closes on the pointer event, which noVNC leaves alone
        if (placement === 'up') document.addEventListener('pointerdown', onDown)
        return () => {
            document.removeEventListener('mousedown', onDown)
            document.removeEventListener('pointerdown', onDown)
        }
    }, [isOpen, isPhone, placement, close])
    useMenuKeys(isOpen && !isPhone, menuRef, triggerRef, close)

    const pick = (row: ComputerMenuRow) => {
        if (row.disabled) return
        if (row.confirmLabel && armed !== row.id) {
            setArmed(row.id)
            return
        }
        if (row.children) {
            setLevel(row.id)
            return
        }
        if (row.opensDownloads) {
            setLevel('downloads')
            downloads.open()
            return
        }
        if (row.href) {
            window.open(row.href, '_blank', 'noopener,noreferrer')
        } else {
            row.onClick?.()
        }
        close()
    }

    const shown = groups.filter((group) => group.length > 0)
    const levelRow =
        level === 'main' || level === 'downloads'
            ? null
            : (shown.flat().find((row) => row.id === level && row.children) ?? null)
    const labelOf = (row: ComputerMenuRow) =>
        armed === row.id && row.confirmLabel ? row.confirmLabel : row.label
    const radioRow = (row: ComputerMenuRow) => (
        <button
            key={row.id}
            type="button"
            role={row.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={row.checked}
            aria-disabled={row.disabled || undefined}
            onClick={() => pick(row)}
            className={cn(
                menuRowClass,
                row.disabled &&
                    'text-[#6E6D6C] cursor-default hover:bg-transparent active:bg-transparent hover:text-[#6E6D6C]'
            )}
        >
            <span className="truncate">{labelOf(row)}</span>
            {row.checked && <Check className="ml-auto h-3.5 w-3.5 text-[#8E8D8C]" />}
            {row.children && <ChevronRight className="ml-auto h-3.5 w-3.5 text-[#8E8D8C]" />}
        </button>
    )

    return (
        <div className="relative flex">
            <button
                ref={triggerRef}
                type="button"
                aria-label="More for the computer"
                aria-haspopup="menu"
                aria-expanded={isOpen}
                onClick={() => (isOpen ? close() : setIsOpen(true))}
                className={cn(
                    iconButtonClass,
                    'w-6 h-6 text-[#8E8D8C] hover:text-white outline-none focus-visible:bg-white/[0.06]',
                    isOpen && 'bg-white/[0.06] text-white'
                )}
            >
                <MoreHorizontal className="h-4 w-4" />
            </button>
            {isOpen && !isPhone && (
                <div
                    ref={menuRef}
                    role="menu"
                    className={cn(
                        placement === 'up'
                            ? 'absolute right-0 bottom-8 origin-bottom-right max-h-[calc(min(100dvh,100dvw)_-_64px)] overflow-y-auto chat-scrollbar'
                            : 'absolute right-0 top-8 origin-top-right',
                        sessionMenuPanelClass,
                        'z-50 w-[260px]'
                    )}
                >
                    {levelRow ? (
                        <>
                            <button
                                type="button"
                                role="menuitem"
                                onClick={() => setLevel('main')}
                                className={cn(menuRowClass, 'text-[#8E8D8C]')}
                            >
                                <ChevronLeft className="h-4 w-4" />
                                <span>{levelRow.label}</span>
                            </button>
                            {levelRow.children!.map(radioRow)}
                        </>
                    ) : level === 'downloads' ? (
                        <>
                            <button
                                type="button"
                                role="menuitem"
                                onClick={() => setLevel('main')}
                                className={cn(menuRowClass, 'text-[#8E8D8C]')}
                            >
                                <ChevronLeft className="h-4 w-4" />
                                <span>Downloads</span>
                            </button>
                            <DownloadsList
                                state={downloads.state}
                                downloadUrl={downloadUrl}
                                onDone={close}
                            />
                        </>
                    ) : (
                        shown.flat().map(radioRow)
                    )}
                </div>
            )}
            {isPhone && (
                <BottomSheet
                    isOpen={isOpen}
                    onClose={close}
                    onBack={() => {
                        if (level === 'main') return false
                        setLevel('main')
                        return true
                    }}
                    depth={level === 'main' ? 1 : 2}
                    ariaLabel="Computer"
                    header={
                        level === 'downloads' || levelRow ? (
                            <SheetHeader
                                title={levelRow ? levelRow.label : 'Downloads'}
                                onBack={() => setLevel('main')}
                            />
                        ) : undefined
                    }
                >
                    {level === 'downloads' ? (
                        <DownloadsList
                            state={downloads.state}
                            downloadUrl={downloadUrl}
                            onDone={close}
                        />
                    ) : (
                        (levelRow ? levelRow.children! : shown.flat()).map((row) => (
                            <SheetRow
                                key={row.id}
                                label={
                                    row.disabled ? (
                                        <span className="text-[#6E6D6C]">{row.label}</span>
                                    ) : (
                                        labelOf(row)
                                    )
                                }
                                active={row.checked}
                                onClick={() => pick(row)}
                            />
                        ))
                    )}
                </BottomSheet>
            )}
        </div>
    )
}

/** LH1-B: the look of a chip in the Computer bar */
const portChipClass =
    'btn-press inline-flex h-6 shrink-0 items-center gap-1.5 rounded-[6px] border border-[#383736] px-[9px] font-mono text-[11.5px] text-[#EDEDEF] whitespace-nowrap hover:bg-[#2A2A2A] transition-colors cursor-pointer outline-none focus-visible:bg-[#2A2A2A]'

/**
 * LH1-B: the apps that run on a port, as chips in the Computer bar: "Port: 3000" and an
 * arrow. A click opens the app in a new tab of the user's own browser. Two apps are two
 * chips; three or more are one chip, "Ports: 3", that opens a flat list of the ports
 */
export const ComputerPortChips: React.FC<{
    ports: number[]
    /** opens the app of one port in the user's browser */
    onOpen: (port: number) => void
}> = ({ ports, onOpen }) => {
    const [isOpen, setIsOpen] = React.useState(false)
    const menuRef = React.useRef<HTMLDivElement | null>(null)
    const triggerRef = React.useRef<HTMLButtonElement | null>(null)
    const close = React.useCallback(() => setIsOpen(false), [])
    const isList = ports.length >= 3
    const isListOpen = isOpen && isList

    React.useEffect(() => {
        if (!isListOpen) return
        const onDown = (event: MouseEvent) => {
            const target = event.target as Node
            if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) close()
        }
        document.addEventListener('mousedown', onDown)
        return () => document.removeEventListener('mousedown', onDown)
    }, [isListOpen, close])
    useMenuKeys(isListOpen, menuRef, triggerRef, close)

    if (ports.length === 0) return null
    if (!isList) {
        return (
            <>
                {ports.map((port) => (
                    <button
                        key={port}
                        type="button"
                        data-testid={`computer-port-${port}`}
                        aria-label={`Open the app on port ${port} in your browser`}
                        onClick={() => onOpen(port)}
                        className={cn(portChipClass, 'group')}
                    >
                        Port: {port}
                        <ArrowUpRight
                            aria-hidden
                            className="h-3 w-3 shrink-0 text-[#8E8D8C] group-hover:text-[#EDEDEF] group-focus-visible:text-[#EDEDEF] transition-colors"
                        />
                    </button>
                ))}
            </>
        )
    }
    return (
        <div className="relative flex shrink-0">
            <button
                ref={triggerRef}
                type="button"
                data-testid="computer-ports"
                aria-haspopup="menu"
                aria-expanded={isListOpen}
                onClick={() => setIsOpen((open) => !open)}
                className={cn(portChipClass, isListOpen && 'bg-[#2A2A2A]')}
            >
                Ports: {ports.length}
            </button>
            {isListOpen && (
                <div
                    ref={menuRef}
                    role="menu"
                    aria-label="Ports"
                    className={cn(
                        'absolute right-0 top-8 origin-top-right',
                        sessionMenuPanelClass,
                        'z-50'
                    )}
                >
                    {ports.map((port) => (
                        <button
                            key={port}
                            type="button"
                            role="menuitem"
                            data-testid={`computer-port-${port}`}
                            onClick={() => {
                                onOpen(port)
                                close()
                            }}
                            className={menuRowClass}
                        >
                            <span className="truncate">Port: {port}</span>
                            <ArrowUpRight
                                aria-hidden
                                className="ml-auto h-3 w-3 shrink-0 text-[#8E8D8C]"
                            />
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}
