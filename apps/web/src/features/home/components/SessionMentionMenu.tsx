import { Folder } from 'lucide-react'
import React from 'react'

import type { BackendSession } from '@/features/sessions/api/session'

import { menuRowClass, sessionMenuPanelClass } from '@/features/sessions/components/SessionMenu'
import { formatRelativeTime } from '@/shared/lib/relativeTime'
import { cn } from '@/shared/lib/utils'

/** the list under "@sessions:" in the prompt box, on home and in a session */
export const SessionMentionMenu: React.FC<{
    dropdownRef: React.RefObject<HTMLDivElement | null>
    position: 'top' | 'bottom'
    isLoading: boolean
    sessions: BackendSession[]
    selectedIndex: number
    setSelectedIndex: (index: number) => void
    onPick: (session: BackendSession) => void
}> = ({ dropdownRef, position, isLoading, sessions, selectedIndex, setSelectedIndex, onPick }) => (
    <div
        ref={dropdownRef}
        data-prompt-menu
        className={cn(
            sessionMenuPanelClass,
            'absolute left-5 z-[100] w-[280px] max-w-[calc(100vw-32px)] max-h-[300px] animate-popover-in',
            position === 'top' ? 'bottom-[calc(100%+8px)]' : 'top-[48px]'
        )}
    >
        {isLoading ? (
            <div className="px-2.5 py-[5px] text-[13px] text-[#8E8D8C]">Loading…</div>
        ) : (
            <div className="flex flex-col overflow-y-auto" style={{ scrollbarWidth: 'none' }}>
                {sessions.length > 0 ? (
                    sessions.slice(0, 10).map((session, idx) => (
                        <button
                            key={session.id}
                            onMouseEnter={() => setSelectedIndex(idx)}
                            onClick={() => onPick(session)}
                            className={cn(
                                menuRowClass,
                                'items-start',
                                selectedIndex === idx &&
                                    'bg-[#2A2A2A] text-white dropdown-item-active'
                            )}
                        >
                            <Folder className="w-4 h-4 mt-[2px] shrink-0 text-[#8E8D8C]" />
                            <div className="flex flex-col min-w-0">
                                <span className="truncate">
                                    {session.title || 'Untitled session'}
                                </span>
                                <span className="text-[12px] text-[#8E8D8C] truncate">
                                    {session.lastMessage || formatRelativeTime(session.updatedAt)}
                                </span>
                            </div>
                        </button>
                    ))
                ) : (
                    <div className="px-2.5 py-[5px] text-[13px] text-[#8E8D8C]">
                        No sessions match
                    </div>
                )}
            </div>
        )}
    </div>
)
