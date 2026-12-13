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
import { cn } from '@/shared/lib/utils'

/** TM2-B: the ⋯ menu of a shell: Rename, Clear, Close (not on the last shell) */
export const ShellMenu: React.FC<{
    name: string
    isPhone: boolean
    canClose: boolean
    onRename: () => void
    onClear: () => void
    onClose: () => void
}> = ({ name, isPhone, canClose, onRename, onClear, onClose }) => {
    const [isOpen, setIsOpen] = React.useState(false)
    const menuRef = React.useRef<HTMLDivElement | null>(null)
    const triggerRef = React.useRef<HTMLButtonElement | null>(null)
    const close = React.useCallback(() => setIsOpen(false), [])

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
                      label: 'Close',
                      icon: <X className={menuIconClass} />,
                      onClick: onClose,
                      tone: 'danger',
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
                onClick={() => setIsOpen((value) => !value)}
                className={cn(
                    'p-1 rounded text-[#8E8D8C] hover:text-white hover:bg-white/10 transition-colors cursor-pointer outline-none focus-visible:bg-white/10',
                    isOpen && 'bg-white/10 text-white'
                )}
            >
                <MoreHorizontal className="h-4 w-4" />
            </button>
            {isOpen && !isPhone && (
                <div
                    ref={menuRef}
                    role="menu"
                    className={cn(
                        'absolute right-0 top-8',
                        sessionMenuPanelClass,
                        'w-[160px] z-30'
                    )}
                >
                    <MenuGroups
                        groups={groups.map((group) =>
                            group.map((row) => ({
                                ...row,
                                onClick: () => {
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
                    <SheetRows groups={groups} />
                </BottomSheet>
            )}
        </div>
    )
}

const SheetRows: React.FC<{ groups: MenuRowSpec[][] }> = ({ groups }) => {
    const { closeThen } = useBottomSheet()
    return (
        <>
            {groups.flat().map((row) => (
                <SheetRow
                    key={row.id}
                    icon={row.icon}
                    label={row.label}
                    danger={row.tone === 'danger'}
                    onClick={() => closeThen(() => row.onClick())}
                />
            ))}
        </>
    )
}
