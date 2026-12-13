import { CaseSensitive, Regex, WholeWord } from 'lucide-react'
import React from 'react'

import { cn } from '@/shared/lib/utils'

export interface SearchFlags {
    matchCase: boolean
    word: boolean
    regex: boolean
}

export const NO_SEARCH_FLAGS: SearchFlags = { matchCase: false, word: false, regex: false }

const TOGGLES = [
    { key: 'matchCase', label: 'Match case', Icon: CaseSensitive },
    { key: 'word', label: 'Whole word', Icon: WholeWord },
    { key: 'regex', label: 'Regex', Icon: Regex },
] as const

/** Aa, ab and .* inside a search box (CA9, FL5): pressed ones get the blue ground */
export const SearchToggles: React.FC<{
    flags: SearchFlags
    onChange: (flags: SearchFlags) => void
}> = ({ flags, onChange }) => (
    <span className="shrink-0 flex items-center gap-0.5">
        {TOGGLES.map(({ key, label, Icon }) => (
            <button
                key={key}
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={flags[key]}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onChange({ ...flags, [key]: !flags[key] })}
                className={cn(
                    'shrink-0 flex items-center justify-center w-5 h-5 rounded text-[#8E8D8C] hover:text-white outline-none cursor-pointer',
                    flags[key] && 'bg-[#2A3447] text-white'
                )}
            >
                <Icon className="w-4 h-4" strokeWidth={1.75} />
            </button>
        ))}
    </span>
)
