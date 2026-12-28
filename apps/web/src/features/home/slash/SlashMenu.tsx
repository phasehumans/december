import { ArrowUpRight, Check, ChevronLeft } from 'lucide-react'
import React from 'react'

import { ShortcutRows } from './shortcuts'
import { getSlashMenuPlacement, type SlashMenuPlacement } from './slashMenuPlacement'

import type { SlashMenuState } from './useSlashMenu'

import { sessionMenuPanelClass } from '@/features/sessions/components/SessionMenu'
import { Modal } from '@/shared/components/ui/Modal'
import { cssRect, toCssPx, viewportSize } from '@/shared/lib/pageZoom'
import { useBackToClose } from '@/shared/lib/useBackToClose'
import { readIsPhone, useIsPhone } from '@/shared/lib/useIsPhone'
import { cn } from '@/shared/lib/utils'

interface SlashMenuProps {
    menu: SlashMenuState
    /** an element inside the prompt box, used to choose the side and to spot outside clicks */
    anchorRef: React.RefObject<HTMLElement | null>
    /** the session bar sits at the bottom of the screen, so its menu always opens above */
    placement?: 'auto' | 'top'
}

// the rows of the ⋯ menus (T4), 40px high on phones (M1-A). the picked row comes from the keys, so no hover colour
const rowClass =
    'flex items-center gap-3 rounded-md pl-2.5 pr-3.5 py-[5px] text-left text-[13px] text-[#EDEDEF] whitespace-nowrap outline-none w-full min-w-0 transition-colors max-md:min-h-10 max-md:px-3.5 max-md:text-[14px]'
const hintClass =
    'ml-auto flex items-center gap-2 min-w-0 text-[12px] max-md:text-[13px] text-[#8F8E8D]'
const emptyClass = 'px-2.5 py-[5px] text-[13px] text-[#8E8D8C]'

/**
 * The slash menu: a small menu under the text, like the @ menu. One line per row,
 * the name on the left and a few words on the right. Skills follow the commands
 * under small labels.
 */
export const SlashMenu: React.FC<SlashMenuProps> = ({ menu, anchorRef, placement = 'auto' }) => {
    const rootRef = React.useRef<HTMLDivElement>(null)
    const listRef = React.useRef<HTMLDivElement>(null)
    const [place, setPlace] = React.useState<SlashMenuPlacement | null>(null)
    const side = place?.side ?? (placement === 'top' ? 'top' : 'bottom')
    const { isOpen, dismiss, selectedIndex } = menu
    const isPhone = useIsPhone()

    // phones: back goes up from a list of choices, then closes the menu. the text stays (B10-A)
    useBackToClose({
        isOpen: isOpen && isPhone,
        onClose: dismiss,
        onBack: () => {
            if (!menu.sub) return false
            menu.back()
            return true
        },
        depth: menu.sub ? 2 : 1,
    })

    // the menu stays in the visible part of the screen. on a phone the keyboard covers
    // the rest, so the side and the height follow the visual viewport while it is open
    React.useLayoutEffect(() => {
        if (!isOpen) return
        const update = () => {
            const box = anchorRef.current?.closest('[data-prompt-box]')
            if (!box) return
            const rect = cssRect(box)
            const viewport = window.visualViewport
            const next = getSlashMenuPlacement({
                boxTop: rect.top,
                boxBottom: rect.bottom,
                viewportTop: toCssPx(viewport?.offsetTop ?? 0),
                viewportHeight: viewport ? toCssPx(viewport.height) : viewportSize().height,
                // the 'auto' default reads as a plain string, so the type is named again
                placement: placement as 'auto' | 'top',
                isUnderBox: readIsPhone(),
            })
            setPlace((prev) =>
                prev && prev.side === next.side && prev.maxHeight === next.maxHeight ? prev : next
            )
        }
        update()
        const viewport = window.visualViewport
        viewport?.addEventListener('resize', update)
        viewport?.addEventListener('scroll', update)
        window.addEventListener('resize', update)
        return () => {
            viewport?.removeEventListener('resize', update)
            viewport?.removeEventListener('scroll', update)
            window.removeEventListener('resize', update)
        }
    }, [isOpen, placement, anchorRef])

    React.useEffect(() => {
        if (!isOpen) return
        const onMouseDown = (event: MouseEvent) => {
            const target = event.target as Node
            if (rootRef.current?.contains(target)) return
            if (anchorRef.current?.closest('[data-prompt-box]')?.contains(target)) return
            dismiss()
        }
        document.addEventListener('mousedown', onMouseDown)
        return () => document.removeEventListener('mousedown', onMouseDown)
    }, [isOpen, dismiss, anchorRef])

    React.useEffect(() => {
        if (!isOpen) return
        const active = listRef.current?.querySelector('[aria-selected="true"]')
        if (active && typeof (active as HTMLElement).scrollIntoView === 'function') {
            ;(active as HTMLElement).scrollIntoView({ block: 'nearest' })
        }
    }, [isOpen, selectedIndex])

    if (!isOpen) return null

    const { sub, items } = menu

    return (
        <div
            ref={rootRef}
            data-prompt-menu
            // keeps the caret in the prompt while the menu is used with the mouse
            onMouseDown={(event) => event.preventDefault()}
            className={cn(
                sessionMenuPanelClass,
                // A11: phones have no room beside a 280px popup: the menu is as wide as the box
                'absolute left-5 z-[100] w-[280px] max-w-[calc(100vw-40px)] max-md:left-0 max-md:w-full max-md:max-w-none animate-popover-in',
                // under the first line of text, over the footer of the box, as the @ menu.
                // phones: under the whole box (M2-A)
                side === 'top'
                    ? 'bottom-[calc(100%+8px)]'
                    : 'top-[48px] max-md:top-[calc(100%+8px)]'
            )}
            // short on room (a phone keyboard): the lists inside shrink and scroll
            style={place ? { maxHeight: place.maxHeight } : undefined}
        >
            {sub && (
                <button
                    type="button"
                    onClick={menu.back}
                    className="flex shrink-0 items-center gap-2 px-2.5 py-[5px] text-[13px] max-md:min-h-10 max-md:text-[14px] text-[#8F8E8D] hover:text-[#D6D5D4] outline-none cursor-pointer self-start"
                >
                    <ChevronLeft className="w-4 h-4" />
                    <span>{sub.title}</span>
                </button>
            )}

            {sub?.text && (
                <p className="px-3 pt-1 pb-2 max-h-[220px] min-h-0 overflow-y-auto text-[12.5px] leading-relaxed text-[#D6D5D4] whitespace-pre-wrap">
                    {sub.text}
                </p>
            )}

            <div
                ref={listRef}
                role="listbox"
                aria-label={sub ? sub.title : 'Commands'}
                className="flex flex-col max-h-[252px] max-md:max-h-[260px] min-h-0 overflow-y-auto no-scrollbar [scrollbar-width:none]"
            >
                {sub
                    ? sub.options.map((option, index) => (
                          <button
                              key={option.id}
                              type="button"
                              role="option"
                              aria-selected={index === selectedIndex}
                              onMouseEnter={() => menu.setSelectedIndex(index)}
                              onClick={() => menu.selectOption(option)}
                              className={cn(
                                  rowClass,
                                  option.pick ? 'cursor-pointer' : 'cursor-default',
                                  index === selectedIndex && 'bg-[#2A2A2A] text-white'
                              )}
                          >
                              <span className="truncate">{option.label}</span>
                              <span className={hintClass}>
                                  {option.hint && <span className="truncate">{option.hint}</span>}
                                  {option.selected && (
                                      <Check className="w-3.5 h-3.5 text-white shrink-0" />
                                  )}
                              </span>
                          </button>
                      ))
                    : items.map((item, index) => {
                          const opensPage =
                              item.type === 'command' &&
                              (item.command.kind === 'navigate' || item.command.kind === 'external')
                          return (
                              <React.Fragment key={item.id}>
                                  <button
                                      type="button"
                                      role="option"
                                      aria-selected={index === selectedIndex}
                                      onMouseEnter={() => menu.setSelectedIndex(index)}
                                      onClick={() => menu.selectItem(item)}
                                      className={cn(
                                          rowClass,
                                          'cursor-pointer',
                                          index === selectedIndex && 'bg-[#2A2A2A] text-white'
                                      )}
                                  >
                                      <span className="shrink-0 whitespace-nowrap">
                                          /{item.name}
                                          {item.type === 'command' && item.args && (
                                              <span className="text-[#7B7A79] max-md:hidden">
                                                  {' '}
                                                  {item.args}
                                              </span>
                                          )}
                                      </span>
                                      <span className={hintClass}>
                                          <span className="truncate">{item.description}</span>
                                          {opensPage && (
                                              <ArrowUpRight className="w-[13px] h-[13px] shrink-0" />
                                          )}
                                      </span>
                                  </button>
                              </React.Fragment>
                          )
                      })}

                {sub && sub.options.length === 0 && !sub.text && (
                    <div className={emptyClass}>{sub.emptyLabel || 'Nothing here'}</div>
                )}
                {!sub && items.length === 0 && <div className={emptyClass}>No commands match</div>}
            </div>
        </div>
    )
}

const tabClass = (active: boolean) =>
    cn(
        'px-2.5 py-1 text-[12px] font-medium rounded-lg transition-colors outline-none cursor-pointer',
        active ? 'bg-[#282828] text-white' : 'text-[#8F8E8D] hover:text-[#D6D5C9]'
    )

/**
 * /help: the commands this box can run, and the keyboard shortcuts.
 * Phones have no keyboard shortcuts, so a phone shows the commands only, in a sheet (P3)
 */
export const SlashHelpPanel: React.FC<{ menu: SlashMenuState }> = ({ menu }) => {
    const [pickedTab, setTab] = React.useState<'commands' | 'shortcuts'>('commands')
    const { helpTab } = menu
    const isPhone = useIsPhone()
    const tab = isPhone ? 'commands' : pickedTab

    React.useEffect(() => {
        if (helpTab) setTab(helpTab)
    }, [helpTab])

    return (
        <Modal
            isOpen={helpTab !== null}
            onClose={menu.closeHelp}
            title="Help"
            maxWidth="max-w-[420px]"
            variant="premium"
            showLogo={false}
            sheetOnPhone
        >
            {!isPhone && (
                <div role="tablist" className="flex items-center gap-1 mb-3">
                    {(['commands', 'shortcuts'] as const).map((value) => (
                        <button
                            key={value}
                            type="button"
                            role="tab"
                            aria-selected={tab === value}
                            onClick={() => setTab(value)}
                            className={tabClass(tab === value)}
                        >
                            {value === 'commands' ? 'Commands' : 'Shortcuts'}
                        </button>
                    ))}
                </div>
            )}
            <div className="flex flex-col max-h-[320px] overflow-y-auto no-scrollbar [scrollbar-width:none]">
                {tab === 'commands' ? (
                    menu.commands.map((command) => (
                        <div
                            key={command.name}
                            className="flex items-center justify-between gap-3 py-1.5 text-[13px]"
                        >
                            <span className="font-medium text-[#EDEDEF] whitespace-nowrap">
                                /{command.name}
                                {command.args && (
                                    <span className="font-normal text-[#7B7A79]">
                                        {' '}
                                        {command.args}
                                    </span>
                                )}
                            </span>
                            <span className="text-[#8F8E8D] truncate">{command.description}</span>
                        </div>
                    ))
                ) : (
                    <ShortcutRows />
                )}
            </div>
        </Modal>
    )
}
