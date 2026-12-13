import React from 'react'

import type { EditorWorkspaceProps } from './EditorWorkspace'

/** the editor's code (CodeMirror and its languages) comes in its own chunk; one retry for a flaky network */
const loadEditor = () =>
    import('./EditorWorkspace').catch(
        () =>
            new Promise<typeof import('./EditorWorkspace')>((resolve, reject) => {
                window.setTimeout(() => {
                    import('./EditorWorkspace').then(resolve, reject)
                }, 800)
            })
    )

const EditorWorkspace = React.lazy(() =>
    loadEditor().then((module) => ({ default: module.EditorWorkspace }))
)

/**
 * The Editor tab, loaded the first time it shows or a file is sent to it (Changes "Open in
 * Editor", /open). After that it stays mounted, so unsaved text survives a tab switch.
 */
export const LazyEditorWorkspace: React.FC<EditorWorkspaceProps> = (props) => {
    const { isVisible, request } = props
    const [isWanted, setIsWanted] = React.useState(Boolean(isVisible || request))

    React.useEffect(() => {
        if (isVisible || request) setIsWanted(true)
    }, [isVisible, request])

    if (!isWanted) return null
    return (
        <React.Suspense fallback={<div className="flex-1 bg-[var(--ws-bg,#191919)]" />}>
            <EditorWorkspace {...props} />
        </React.Suspense>
    )
}
