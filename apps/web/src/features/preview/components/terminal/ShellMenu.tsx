import { Eraser, MoreHorizontal, Pencil, X } from 'lucide-react'
import React from 'react'

import {
    MenuGroups,
    menuIconClass,
    sessionMenuPanelClass,
    useMenuKeys,
    type MenuRowSpec,
} from '@/features/sessions/components/SessionMenu'
import { BottomSheet, SheetRow, useBottomSheet } from '@/shared/components/ui/BottomSheet'
import { iconButtonClass } from '@/shared/components/ui/buttonStyles'
import { cn } from '@/shared/lib/utils'

/** the words of the Close row once it asks (review V5-B): "Stop npm and close?" */
export const closeQuestion = (program: string): string => `Stop ${program} and close?`

/**
 * TM2-B: the ⋯ menu of a shell: Rename, Clear, Close (not on the last shell). Review V5-B:
 * when a program runs in the shell, Close first turns into "Stop npm and close?" in its own
 * row (y or a second click closes, n or Esc keeps the shell).
 */
export const ShellMenu: React.FC<{
    name: string
    isPhone: boolean
    canClose: boolean
    /** the program running in the shell, e.g. "npm"; null when it waits at its prompt */
    running?: string | null
    onRename: () => void
    onClear: () => void
    onClose: () => void
}> = ({ name, isPhone, canClose, running = null, onRename, onClear, onClose }) => {
    const [isOpen, setIsOpen] = React.useState(false)
    // Close was pressed once while a program runs: the row asks
    const [isAsking, setIsAsking] = React.useState(false)
    const menuRef = React.useRef<HTMLDivElement | null>(null)
    const triggerRef = React.useRef<HTMLButtonElement | null>(null)
    const close = React.useCallback(() => {
        setIsOpen(false)
        setIsAsking(false)
    }, [])

    // the question takes y and n while it shows (desktop; the sheet is tapped)
    React.useEffect(() => {
        if (!isAsking || isPhone) return
        const onKey = (event: KeyboardEvent) => {
            const key = event.key.toLowerCase()
            if (key === 'y') {
                event.preventDefault()
                close()
                onClose()
            } else if (key === 'n') {
                event.preventDefault()
                setIsAsking(false)
            }
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
    }, [isAsking, isPhone, close, onClose])

    const askOrClose = (): boolean => {
        if (running && !isAsking) {
            setIsAsking(true)
            return false
        }
        return true
    }

    React.useEffect(() => {
        if (!isOpen || isPhone) return
        const onDown = (event: MouseEvent) => {
            const target = event.target as Node
            if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) close()
        }
        document.addEventListener('mousedown', onDown)
        return () => document.removeEventListener('mousedown', onDown)
    }, [isOpen, isPhone, close])
    useMenuKeys(isOpen && !isPhone, menuRef, triggerRef, close)

    const groups: MenuRowSpec[][] = [
        [
            {
                id: 'rename',
                label: 'Rename',
                icon: <Pencil className={menuIconClass} />,
                onClick: onRename,
            },
            {
                id: 'clear',
                label: 'Clear',
                icon: <Eraser className={menuIconClass} />,
                onClick: onClear,
            },
        ],
        canClose
            ? [
                  {
                      id: 'close',
                      label: isAsking && running ? closeQuestion(running) : 'Close',
                      icon: <X className={menuIconClass} />,
                      onClick: onClose,
                      tone: 'danger',
                      ...(isAsking && !isPhone && { keys: 'y / n' }),
                  },
              ]
            : [],
    ]

    return (
        <div className="relative flex shrink-0">
            <button
                ref={triggerRef}
                type="button"
                aria-label={`More for ${name}`}
                aria-haspopup="menu"
                aria-expanded={isOpen}
                onClick={() => {
                    if (isOpen) close()
                    else setIsOpen(true)
                }}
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
                        'absolute right-0 top-8 origin-top-right',
                        sessionMenuPanelClass,
                        'w-[160px] z-30'
                    )}
                >
                    <MenuGroups
                        groups={groups.map((group) =>
                            group.map((row) => ({
                                ...row,
                                onClick: () => {
                                    if (row.id === 'close' && !askOrClose()) return
                                    close()
                                    row.onClick()
                                },
                            }))
                        )}
                    />
                </div>
            )}
            {isPhone && (
                <BottomSheet isOpen={isOpen} onClose={close} ariaLabel={name}>
                    <SheetRows groups={groups} isAsking={isAsking} askOrClose={askOrClose} />
                </BottomSheet>
            )}
        </div>
    )
}

const SheetRows: React.FC<{
    groups: MenuRowSpec[][]
    isAsking: boolean
    askOrClose: () => boolean
}> = ({ groups, isAsking, askOrClose }) => {
    const { closeThen } = useBottomSheet()
    return (
        <>
            {groups.flat().map((row) => (
                <SheetRow
                    key={row.id}
                    icon={row.icon}
                    label={row.label}
                    danger={row.tone === 'danger' && !(row.id === 'close' && isAsking)}
                    confirm={row.id === 'close' && isAsking}
                    onClick={() => {
                        // the first tap on Close asks when a program runs; the second closes
                        if (row.id === 'close' && !askOrClose()) return
                        closeThen(() => row.onClick())
                    }}
                />
            ))}
        </>
    )
}
