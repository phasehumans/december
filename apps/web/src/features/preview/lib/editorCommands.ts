import { scoreFilePath } from './editorFiles'

/** one action of the command list (LY3-A): ⌘⇧P, or `>` in ⌘P */
export interface EditorCommand {
    id: string
    label: string
    /** its keys, as the list shows them */
    keys?: string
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
    searchInFiles: () => void
    format: () => void
    toggleWrap: () => void
    fold: (kind: 'fold' | 'unfold' | 'foldAll' | 'unfoldAll') => void
    addCursor: (where: 'above' | 'below') => void
    toggleProblems: () => void
    runCheck: () => void
    newFile: () => void
    newFolder: () => void
    save: () => void
    toggleAutoSave: () => void
    closeTab: () => void
    togglePreview: () => void
}

/** LY3-A: every action of the Editor with its keys */
export const editorCommands = (data: EditorCommandHandlers): EditorCommand[] => {
    const { hasEditor, canEdit } = data
    return [
        { id: 'go-to-file', label: 'Go to file', keys: '⌘P', run: data.goToFile, enabled: true },
        {
            id: 'go-to-symbol',
            label: 'Go to symbol',
            keys: '⌘⇧O',
            run: data.goToSymbol,
            enabled: hasEditor,
        },
        {
            id: 'go-to-line',
            label: 'Go to line',
            keys: '⌃G',
            run: data.goToLine,
            enabled: hasEditor,
        },
        { id: 'find', label: 'Find', keys: '⌘F', run: () => data.find(false), enabled: hasEditor },
        {
            id: 'replace',
            label: 'Replace',
            keys: '⌘⌥F',
            run: () => data.find(true),
            enabled: hasEditor && canEdit,
        },
        {
            id: 'search-in-files',
            label: 'Search in files',
            keys: '⌘⇧F',
            run: data.searchInFiles,
            enabled: true,
        },
        {
            id: 'format',
            label: 'Format document',
            keys: '⇧⌥F',
            run: data.format,
            enabled: hasEditor && canEdit,
        },
        {
            id: 'wrap',
            label: data.isWrapped ? 'Turn off word wrap' : 'Turn on word wrap',
            keys: '⌥Z',
            run: data.toggleWrap,
            enabled: hasEditor,
        },
        {
            id: 'fold',
            label: 'Fold',
            keys: '⌘⌥[',
            run: () => data.fold('fold'),
            enabled: hasEditor,
        },
        {
            id: 'unfold',
            label: 'Unfold',
            keys: '⌘⌥]',
            run: () => data.fold('unfold'),
            enabled: hasEditor,
        },
        {
            id: 'fold-all',
            label: 'Fold all',
            keys: '⌃⌥[',
            run: () => data.fold('foldAll'),
            enabled: hasEditor,
        },
        {
            id: 'unfold-all',
            label: 'Unfold all',
            keys: '⌃⌥]',
            run: () => data.fold('unfoldAll'),
            enabled: hasEditor,
        },
        {
            id: 'cursor-above',
            label: 'Add cursor above',
            keys: '⌘⌥↑',
            run: () => data.addCursor('above'),
            enabled: hasEditor,
        },
        {
            id: 'cursor-below',
            label: 'Add cursor below',
            keys: '⌘⌥↓',
            run: () => data.addCursor('below'),
            enabled: hasEditor,
        },
        {
            id: 'problems',
            label: data.problemsShown ? 'Hide problems' : 'Show problems',
            keys: '⌘⇧M',
            run: data.toggleProblems,
            enabled: true,
        },
        { id: 'check', label: 'Run check', run: data.runCheck, enabled: canEdit },
        { id: 'new-file', label: 'New file', run: data.newFile, enabled: canEdit },
        { id: 'new-folder', label: 'New folder', run: data.newFolder, enabled: canEdit },
        { id: 'save', label: 'Save', keys: '⌘S', run: data.save, enabled: hasEditor && canEdit },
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
