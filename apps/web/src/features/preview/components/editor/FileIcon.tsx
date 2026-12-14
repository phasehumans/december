import {
    File,
    FileCode,
    FileCog,
    FileImage,
    FileJson,
    FileLock,
    FileText,
    type LucideIcon,
} from 'lucide-react'
import React from 'react'

import { fileIconKind, type FileIconKind } from '@/features/preview/lib/editorFiles'
import { cn } from '@/shared/lib/utils'

const ICONS: Record<FileIconKind, LucideIcon> = {
    code: FileCode,
    json: FileJson,
    text: FileText,
    image: FileImage,
    config: FileCog,
    lock: FileLock,
    file: File,
}

/** L1-B: the common types get a short mark in a soft colour, like an IDE; the rest an icon */
const TS = { text: 'TS', color: '#5B8DC9' }
const JS = { text: 'JS', color: '#C9B45B' }
const JSON_MARK = { text: '{}', color: '#C9B45B' }
const MD = { text: 'M↓', color: '#8E8D8C' }
const MARKS: Record<string, { text: string; color: string }> = {
    ts: TS,
    mts: TS,
    cts: TS,
    tsx: { text: 'TSX', color: '#5B8DC9' },
    js: JS,
    mjs: JS,
    cjs: JS,
    jsx: { text: 'JSX', color: '#C9B45B' },
    json: JSON_MARK,
    jsonc: JSON_MARK,
    md: MD,
    mdx: MD,
    py: { text: 'PY', color: '#6F9BC4' },
    go: { text: 'GO', color: '#5FAFC2' },
    rs: { text: 'RS', color: '#C48E6C' },
    css: { text: '#', color: '#8E87C4' },
    scss: { text: '#', color: '#C27BA0' },
    html: { text: '<>', color: '#C9866C' },
    sh: { text: '$', color: '#7FB08A' },
    sql: { text: 'SQL', color: '#C9A15B' },
    yml: { text: 'YML', color: '#A08EC4' },
    yaml: { text: 'YML', color: '#A08EC4' },
}

const markOf = (path: string) => {
    const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
    if (name.endsWith('-lock.json')) return null
    const dot = name.lastIndexOf('.')
    return dot > 0 ? (MARKS[name.slice(dot + 1)] ?? null) : null
}

/** a small mark for a file, from its name (I2, L1-B) */
export const FileIcon: React.FC<{ path: string; className?: string }> = ({ path, className }) => {
    const mark = markOf(path)
    if (mark) {
        return (
            <span
                aria-hidden="true"
                data-testid="file-mark"
                style={{ color: mark.color }}
                className={cn(
                    'inline-flex w-3.5 h-3.5 shrink-0 items-center justify-center font-mono text-[9px] font-bold leading-none tracking-[-0.06em]',
                    className
                )}
            >
                {mark.text}
            </span>
        )
    }
    const Icon = ICONS[fileIconKind(path)]
    return (
        <Icon
            aria-hidden="true"
            strokeWidth={1.75}
            className={cn('w-3.5 h-3.5 shrink-0 text-[#8E8D8C]', className)}
        />
    )
}
