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

/** a small grey icon for a file, from its name (I2) */
export const FileIcon: React.FC<{ path: string; className?: string }> = ({ path, className }) => {
    const Icon = ICONS[fileIconKind(path)]
    return (
        <Icon
            aria-hidden="true"
            strokeWidth={1.75}
            className={cn('w-3.5 h-3.5 shrink-0 text-[#8E8D8C]', className)}
        />
    )
}
