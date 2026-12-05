import { Folder } from 'lucide-react'
import React from 'react'

import type { BackendSession } from '@/features/sessions/api/session'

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
        className={`absolute left-5 z-[100] w-[280px] max-w-[calc(100vw-32px)] bg-[#1E1E1E] border border-[#2A2928] rounded-2xl p-1 shadow-lg shadow-black/40 font-sans flex flex-col max-h-[300px] animate-in fade-in zoom-in-95 duration-150 ${position === 'top' ? 'bottom-[calc(100%+8px)]' : 'top-[48px]'}`}
    >
        <div className="px-3 py-1.5 mb-0.5">
            <span className="text-[11.5px] font-medium text-[#8F8E8D]">Sessions</span>
        </div>
        {isLoading ? (
            <div className="px-3 py-2 text-[12.5px] text-[#8F8E8D]">Loading...</div>
        ) : (
            <div
                className="flex flex-col overflow-y-auto px-0.5 pb-0.5"
                style={{ scrollbarWidth: 'none' }}
            >
                {sessions.length > 0 ? (
                    sessions.slice(0, 10).map((session, idx) => (
                        <button
                            key={session.id}
                            onMouseEnter={() => setSelectedIndex(idx)}
                            onClick={() => onPick(session)}
                            className={`flex items-start gap-3 px-3 py-1.5 rounded-xl transition-colors text-left w-full outline-none ${selectedIndex === idx ? 'bg-[#252525] dropdown-item-active' : 'hover:bg-[#252525]'}`}
                        >
                            <Folder
                                className={`w-4 h-4 mt-[2px] ${selectedIndex === idx ? 'text-[#EDEDEF]' : 'text-[#8F8E8D]'}`}
                            />
                            <div className="flex flex-col min-w-0 leading-tight gap-0.5">
                                <span className="text-[12.5px] font-medium text-[#EDEDEF] truncate">
                                    {session.title || 'Untitled session'}
                                </span>
                                <span className="text-[11.5px] text-[#8F8E8D] truncate">
                                    {session.lastMessage ||
                                        new Date(session.updatedAt).toLocaleDateString()}
                                </span>
                            </div>
                        </button>
                    ))
                ) : (
                    <div className="px-3 py-2 text-center text-[12.5px] text-[#8F8E8D]">
                        No sessions found.
                    </div>
                )}
            </div>
        )}
    </div>
)
