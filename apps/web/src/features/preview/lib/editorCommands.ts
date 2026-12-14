import { scoreFilePath } from './editorFiles'

/** one action of the command list (LY3-A): ⌘⇧P, or `>` in ⌘P. No key labels (K3-A) */
export interface EditorCommand {
    id: string
    label: string
    run: () => void
    /** greyed when it can not run now (no file open, read only) */
    enabled: boolean
}

/** the commands that match what was typed after `>`, best first; all of them when empty */
export const filterCommands = (commands: EditorCommand[], query: string): EditorCommand[] => {
    const typed = query.trim()
    if (!typed) return commands
    return commands
        .map((command) => ({ command, score: scoreFilePath(command.label, typed) }))
        .filter((row): row is { command: EditorCommand; score: number } => row.score !== null)
        .sort((a, b) => b.score - a.score)
        .map((row) => row.command)
}

/** what the ⌘P box lists, from the first letter typed: `>` commands, `@` symbols, `:` a line */
export type QuickOpenMode = 'files' | 'commands' | 'symbols' | 'line'

export const quickOpenMode = (query: string): QuickOpenMode => {
    if (query.startsWith('>')) return 'commands'
    if (query.startsWith('@')) return 'symbols'
    if (query.startsWith(':')) return 'line'
    return 'files'
}

/** the text after the mode's first letter */
export const quickOpenText = (query: string) =>
    quickOpenMode(query) === 'files' ? query : query.slice(1)

/** what the command list can run, and what is possible now */
export interface EditorCommandHandlers {
    hasEditor: boolean
    canEdit: boolean
    isWrapped: boolean
    autoSave: boolean
    problemsShown: boolean
    isMarkdown: boolean
    hasTab: boolean
    goToFile: () => void
    goToSymbol: () => void
    goToLine: () => void
    find: (replace: boolean) => void
    format: () => void
    toggleWrap: () => void
    toggleProblems: () => void
    runCheck: () => void
    newFile: () => void
    newFolder: () => void
    save: () => void
    toggleAutoSave: () => void
    closeTab: () => void
    togglePreview: () => void
}

/** LY3-A: the useful actions of the Editor; S4-B: fold and more cursors stay on keys */
export const editorCommands = (data: EditorCommandHandlers): EditorCommand[] => {
    const { hasEditor, canEdit } = data
    return [
        { id: 'go-to-file', label: 'Go to file', run: data.goToFile, enabled: true },
        {
            id: 'go-to-symbol',
            label: 'Go to symbol',
            run: data.goToSymbol,
            enabled: hasEditor,
        },
        {
            id: 'go-to-line',
            label: 'Go to line',
            run: data.goToLine,
            enabled: hasEditor,
        },
        { id: 'find', label: 'Find', run: () => data.find(false), enabled: hasEditor },
        {
            id: 'replace',
            label: 'Replace',
            run: () => data.find(true),
            enabled: hasEditor && canEdit,
        },
        {
            id: 'format',
            label: 'Format document',
            run: data.format,
            enabled: hasEditor && canEdit,
        },
        {
            id: 'wrap',
            label: data.isWrapped ? 'Turn off word wrap' : 'Turn on word wrap',
            run: data.toggleWrap,
            enabled: hasEditor,
        },
        {
            id: 'problems',
            label: data.problemsShown ? 'Hide problems' : 'Show problems',
            run: data.toggleProblems,
            enabled: true,
        },
        { id: 'check', label: 'Run check', run: data.runCheck, enabled: canEdit },
        { id: 'new-file', label: 'New file', run: data.newFile, enabled: canEdit },
        { id: 'new-folder', label: 'New folder', run: data.newFolder, enabled: canEdit },
        { id: 'save', label: 'Save', run: data.save, enabled: hasEditor && canEdit },
        {
            id: 'auto-save',
            label: data.autoSave ? 'Turn off auto save' : 'Turn on auto save',
            run: data.toggleAutoSave,
            enabled: true,
        },
        ...(data.isMarkdown
            ? [
                  {
                      id: 'preview',
                      label: 'Toggle markdown preview',
                      run: data.togglePreview,
                      enabled: true,
                  },
              ]
            : []),
        { id: 'close-tab', label: 'Close tab', run: data.closeTab, enabled: data.hasTab },
    ]
}
