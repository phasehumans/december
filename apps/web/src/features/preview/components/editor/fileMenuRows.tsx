import {
    Copy,
    FileDiff,
    Github,
    Gitlab,
    MessageSquare,
    Pencil,
    Undo2,
    WrapText,
} from 'lucide-react'
import React from 'react'

import { COPY_PATH_ROW } from './EditorMenu'

import type { MenuRowSpec } from '@/features/sessions/components/SessionMenu'

import { menuIconClass } from '@/features/sessions/components/SessionMenu'

/** what can be done with one file of the Editor; a row shows only when it has its action */
export interface FileMenuActions {
    onAsk?: () => void
    onShowChanges?: () => void
    onUndo?: () => void
    /** December works, or the computer is not ready */
    isUndoOff?: boolean
    onEdit?: () => void
    isEditOff?: boolean
    wrap?: { isOn: boolean; onToggle: () => void }
    /** the file on the git host; no link before a push */
    host?: { name: 'GitHub' | 'GitLab'; url: string | null }
    onCopyPath: () => unknown
}

/** M-A, M-C, M-R: the one menu of a file, on ⋯, on its tab and in the lists */
export const fileMenuRows = (actions: FileMenuActions): MenuRowSpec[] => {
    const { onAsk, onShowChanges, onUndo, isUndoOff, onEdit, isEditOff, wrap, host } = actions
    const rows: (MenuRowSpec | false | undefined)[] = [
        onAsk && {
            id: 'ask',
            label: 'Ask about this file',
            icon: <MessageSquare className={menuIconClass} />,
            onClick: onAsk,
        },
        onShowChanges && {
            id: 'show-changes',
            label: 'Show changes',
            icon: <FileDiff className={menuIconClass} />,
            onClick: onShowChanges,
        },
        onUndo && {
            id: 'undo',
            label: 'Undo changes',
            icon: <Undo2 className={menuIconClass} />,
            disabled: isUndoOff,
            onClick: onUndo,
        },
        onEdit && {
            id: 'edit',
            label: 'Edit file',
            icon: <Pencil className={menuIconClass} />,
            disabled: isEditOff,
            onClick: onEdit,
        },
        wrap && {
            id: 'wrap',
            label: 'Wrap long lines',
            icon: <WrapText className={menuIconClass} />,
            checked: wrap.isOn,
            onClick: wrap.onToggle,
        },
        host && {
            id: 'host',
            label: `Open on ${host.name}`,
            icon:
                host.name === 'GitLab' ? (
                    <Gitlab className={menuIconClass} />
                ) : (
                    <Github className={menuIconClass} />
                ),
            disabled: !host.url,
            note: host.url ? undefined : 'Not pushed',
            onClick: () => {
                if (host.url) window.open(host.url, '_blank', 'noopener,noreferrer')
            },
        },
        {
            id: COPY_PATH_ROW,
            label: 'Copy path',
            icon: <Copy className={menuIconClass} />,
            onClick: actions.onCopyPath,
        },
    ]
    return rows.filter((row): row is MenuRowSpec => Boolean(row))
}
