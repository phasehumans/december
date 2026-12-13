import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// the Editor tab as an IDE (I1-I8): Explorer, tabs, status bar, Search and file actions
const files: Record<string, string> = {}
const calls: { name: string; args: unknown[] }[] = []
let searchMatches: {
    path: string
    line: number
    preview: string
    matchStart: number
    matchLength: number
}[] = []
let createError: Error | null = null

mock.module('../src/features/preview/api/sessionFiles', () => ({
    sessionFilesAPI: {
        getSessionFile: async (_sessionId: string, path: string) => ({
            path,
            content: files[path] ?? '',
        }),
        listSessionFiles: async () => ({ files: Object.keys(files).sort(), truncated: false }),
        saveSessionFile: async (sessionId: string, path: string, content: string) => {
            calls.push({ name: 'save', args: [sessionId, path, content] })
            files[path] = content
            return { path, size: content.length }
        },
        createSessionFile: async (sessionId: string, path: string) => {
            calls.push({ name: 'create', args: [sessionId, path] })
            if (createError) throw createError
            files[path] = ''
            return { path, size: 0 }
        },
        deleteSessionFile: async (sessionId: string, path: string) => {
            calls.push({ name: 'delete', args: [sessionId, path] })
            delete files[path]
            return { path }
        },
        renameSessionFile: async (sessionId: string, from: string, to: string) => {
            calls.push({ name: 'rename', args: [sessionId, from, to] })
            files[to] = files[from] ?? ''
            delete files[from]
            return { from, to }
        },
        searchSessionFiles: async (
            sessionId: string,
            query: string,
            options: { matchCase: boolean }
        ) => {
            calls.push({ name: 'search', args: [sessionId, query, options.matchCase] })
            return { matches: searchMatches, truncated: false }
        },
    },
}))

const { render, screen, cleanup, fireEvent, waitFor, act, within } =
    await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { EditorView } = await import('@codemirror/view')
const { useAppStore } = await import('../src/app/store')
const { EditorWorkspace } = await import('../src/features/preview/components/EditorWorkspace')
const { openEditorTab, tabAfterClose } = await import('../src/features/preview/lib/editorTabs')
const { changeMarkers, detectIndent, firstFileToOpen, languageName, visibleTreeRows } =
    await import('../src/features/preview/lib/editorFiles')
const { buildEditorTree } = await import('../src/features/preview/lib/editorFiles')

const copied: string[] = []
Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
        writeText: async (text: string) => {
            copied.push(text)
        },
    },
})

beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    for (const key of Object.keys(files)) delete files[key]
    files['src/app.ts'] = 'const a = 1\nconst b = 2\nexport { a, b }'
    files['src/lib/util.ts'] = 'export const util = true\n'
    files['package.json'] = '{\n    "name": "x"\n}\n'
    calls.length = 0
    copied.length = 0
    searchMatches = []
    createError = null
    useAppStore.setState({ gitDiff: null, messages: [] })
})

afterEach(() => {
    cleanup()
})

type Props = React.ComponentProps<typeof EditorWorkspace>

const renderEditor = (props: Partial<Props> = {}) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const all: Props = {
        sessionId: 'session-1',
        isVisible: true,
        machineStatus: 'ready',
        ...props,
    }
    const view = render(
        <QueryClientProvider client={client}>
            <EditorWorkspace {...all} />
        </QueryClientProvider>
    )
    return {
        ...view,
        rerenderWith: (next: Partial<Props>) =>
            view.rerender(
                <QueryClientProvider client={client}>
                    <EditorWorkspace {...all} {...next} />
                </QueryClientProvider>
            ),
    }
}

const editorView = () => {
    const dom = screen.getByTestId('editor-host').querySelector('.cm-editor') as HTMLElement
    const view = EditorView.findFromDOM(dom)
    if (!view) throw new Error('no editor')
    return view
}

const openedText = async (text: RegExp) =>
    waitFor(() => {
        expect(editorView().state.doc.toString()).toMatch(text)
        expect(screen.getByTestId('editor-host').classList.contains('hidden')).toBe(false)
    })

const tree = () => screen.getByRole('tree', { name: 'Files' })
const row = (path: string) => within(tree()).getByTitle(path)
const tabNames = () =>
    screen
        .queryAllByRole('tab')
        .filter((tab) => tab.hasAttribute('data-tab-path'))
        .map((tab) => tab.getAttribute('data-tab-path'))
const tabOf = (path: string) =>
    screen
        .getAllByRole('tab')
        .find((tab) => tab.getAttribute('data-tab-path') === path) as HTMLElement

describe('editor helpers', () => {
    test('a preview tab takes the place of the preview; a kept tab goes after the active one', () => {
        let tabs = openEditorTab({ tabs: [], path: 'a.ts', preview: true, activePath: null })
        tabs = openEditorTab({ tabs, path: 'b.ts', preview: true, activePath: 'a.ts' })
        expect(tabs).toEqual([{ path: 'b.ts', preview: true }])
        tabs = openEditorTab({ tabs, path: 'b.ts', preview: false, activePath: 'b.ts' })
        expect(tabs).toEqual([{ path: 'b.ts', preview: false }])
        tabs = openEditorTab({ tabs, path: 'c.ts', preview: false, activePath: 'b.ts' })
        tabs = openEditorTab({ tabs, path: 'd.ts', preview: false, activePath: 'b.ts' })
        expect(tabs.map((tab) => tab.path)).toEqual(['b.ts', 'd.ts', 'c.ts'])
        expect(tabAfterClose(tabs, 'd.ts')).toBe('c.ts')
        expect(tabAfterClose(tabs, 'c.ts')).toBe('d.ts')
    })

    test('markers, first file, indent, language and visible rows', () => {
        const markers = changeMarkers([
            { filePath: 'src/a.ts', action: 'modified' },
            { filePath: '/src/b.ts', action: 'created' },
            { filePath: 'c.ts', action: 'deleted' },
        ])
        expect(Object.fromEntries(markers)).toEqual({
            'src/a.ts': 'M',
            'src/b.ts': 'A',
            'c.ts': 'D',
        })
        expect(firstFileToOpen({ files: ['a.ts', 'Readme.MD'], changed: ['a.ts'] })).toBe(
            'Readme.MD'
        )
        expect(firstFileToOpen({ files: ['a.ts', 'b.ts'], changed: ['gone.ts', 'b.ts'] })).toBe(
            'b.ts'
        )
        expect(firstFileToOpen({ files: ['docs/README.md'], changed: [] })).toBe(null)
        expect(detectIndent('a\n    b\n        c\n    d')).toEqual({ tabs: false, size: 4 })
        expect(detectIndent('a\n\tb\n\t\tc')).toEqual({ tabs: true, size: 4 })
        expect(detectIndent('plain')).toEqual({ tabs: false, size: 2 })
        expect(languageName('src/App.tsx')).toBe('TypeScript JSX')
        expect(languageName('Dockerfile')).toBe('Dockerfile')
        expect(languageName('notes')).toBe('Plain Text')
        const nodes = buildEditorTree(['src/a.ts', 'src/lib/b.ts', 'README.md'])
        expect(
            visibleTreeRows(nodes, new Set(['src'])).map((r) => `${r.depth}:${r.node.path}`)
        ).toEqual(['0:src', '1:src/lib', '1:src/a.ts', '0:README.md'])
    })
})

describe('Explorer', () => {
    test('always shows on desktop: no hide button, ⌘B does nothing, an old hidden setting is not read', async () => {
        window.localStorage.setItem(
            'december:editor-explorer:session-1',
            JSON.stringify({ shown: false, width: 300 })
        )
        renderEditor()
        await waitFor(() => expect(row('src')).toBeTruthy())
        expect(screen.queryByRole('button', { name: 'Hide the Explorer' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Show the Explorer' })).toBeNull()
        // the kept width still holds
        expect(screen.getByTestId('editor-sidebar').style.width).toBe('300px')
        fireEvent.keyDown(window, { key: 'b', metaKey: true })
        expect(screen.getByTestId('editor-sidebar')).toBeTruthy()
    })

    test('folders open, arrow keys move and Enter opens a file', async () => {
        renderEditor()
        await waitFor(() => expect(row('src')).toBeTruthy())
        fireEvent.click(row('src'))
        expect(row('src/app.ts')).toBeTruthy()
        // src, src/lib, src/app.ts, package.json
        const list = tree()
        fireEvent.keyDown(list, { key: 'ArrowDown' })
        fireEvent.keyDown(list, { key: 'ArrowRight' })
        expect(row('src/lib/util.ts')).toBeTruthy()
        fireEvent.keyDown(list, { key: 'ArrowDown' })
        fireEvent.keyDown(list, { key: 'Enter' })
        await openedText(/export const util = true/)
        // Left on a file goes to its folder, Left again closes it
        fireEvent.keyDown(list, { key: 'ArrowLeft' })
        fireEvent.keyDown(list, { key: 'ArrowLeft' })
        expect(within(tree()).queryByTitle('src/lib/util.ts')).toBeNull()
    })

    test('changed files get their letter, a closed folder with changes a dot', async () => {
        useAppStore.setState({
            gitDiff: [
                'diff --git a/src/app.ts b/src/app.ts',
                '--- a/src/app.ts',
                '+++ b/src/app.ts',
                '@@ -1,1 +1,1 @@',
                '-const a = 0',
                '+const a = 1',
                'diff --git a/src/new.ts b/src/new.ts',
                'new file mode 100644',
                '--- /dev/null',
                '+++ b/src/new.ts',
                '@@ -0,0 +1 @@',
                '+x',
                '',
            ].join('\n'),
        })
        files['src/new.ts'] = 'x'
        files['README.md'] = '# hi'
        renderEditor()
        await waitFor(() => expect(row('src')).toBeTruthy())
        expect(within(row('src')).getByTestId('folder-change-dot')).toBeTruthy()
        fireEvent.click(row('src'))
        expect(within(row('src/app.ts')).getByTestId('change-marker').textContent).toBe('M')
        expect(within(row('src/new.ts')).getByTestId('change-marker').textContent).toBe('A')
        expect(within(row('package.json')).queryByTestId('change-marker')).toBeNull()
    })
})

describe('tabs', () => {
    test('a single click opens a preview the next click replaces; a double click keeps it', async () => {
        renderEditor()
        await waitFor(() => expect(row('src')).toBeTruthy())
        fireEvent.click(row('package.json'))
        await openedText(/"name"/)
        expect(tabNames()).toEqual(['package.json'])
        expect(tabOf('package.json').getAttribute('data-preview')).toBe('true')

        fireEvent.click(row('src'))
        fireEvent.click(row('src/app.ts'))
        await openedText(/const a = 1/)
        expect(tabNames()).toEqual(['src/app.ts'])

        fireEvent.doubleClick(row('src/app.ts'))
        expect(tabOf('src/app.ts').getAttribute('data-preview')).toBe(null)
        fireEvent.click(row('package.json'))
        await openedText(/"name"/)
        expect(tabNames()).toEqual(['src/app.ts', 'package.json'])
    })

    test('an edit keeps a preview tab; each tab keeps its own unsaved text', async () => {
        renderEditor()
        await waitFor(() => expect(row('src')).toBeTruthy())
        fireEvent.click(row('package.json'))
        await openedText(/"name"/)
        act(() => {
            editorView().dispatch({ changes: { from: 0, insert: '// mine\n' } })
        })
        expect(tabOf('package.json').getAttribute('data-preview')).toBe(null)
        fireEvent.click(row('src'))
        fireEvent.click(row('src/app.ts'))
        await openedText(/^const a = 1/)
        expect(tabNames()).toEqual(['package.json', 'src/app.ts'])
        fireEvent.click(tabOf('package.json'))
        await openedText(/^\/\/ mine\n\{/)
        expect(within(tabOf('package.json')).getByTestId('editor-unsaved')).toBeTruthy()
        expect(screen.getByTestId('editor-status-bar').textContent).toContain('Unsaved')
    })

    test('× closes a saved tab at once; an unsaved one asks first', async () => {
        renderEditor({ request: { path: 'src/app.ts', id: 1 } })
        await openedText(/const a = 1/)
        act(() => {
            editorView().dispatch({ changes: { from: 0, insert: 'x' } })
        })
        fireEvent.click(screen.getByRole('button', { name: 'Close app.ts' }))
        expect(screen.getByText('app.ts has unsaved changes')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        expect(tabNames()).toEqual(['src/app.ts'])

        fireEvent.click(screen.getByRole('button', { name: 'Close app.ts' }))
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        await waitFor(() => expect(tabNames()).toEqual([]))
        expect(calls.find((call) => call.name === 'save')?.args[2]).toBe(
            'xconst a = 1\nconst b = 2\nexport { a, b }'
        )
        expect(screen.getByText('No file open')).toBeTruthy()
    })

    test('middle click closes; Close others keeps one; Copy path copies it', async () => {
        const { rerenderWith } = renderEditor({ request: { path: 'src/app.ts', id: 1 } })
        await openedText(/const a = 1/)
        rerenderWith({ request: { path: 'package.json', id: 2 } })
        await openedText(/"name"/)
        rerenderWith({ request: { path: 'src/lib/util.ts', id: 3 } })
        await openedText(/util/)
        expect(tabNames()).toEqual(['src/app.ts', 'package.json', 'src/lib/util.ts'])

        fireEvent(
            tabOf('package.json'),
            new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })
        )
        expect(tabNames()).toEqual(['src/app.ts', 'src/lib/util.ts'])

        fireEvent.contextMenu(tabOf('src/app.ts'), { clientX: 40, clientY: 20 })
        fireEvent.click(screen.getByRole('menuitem', { name: 'Copy path' }))
        await waitFor(() => expect(copied).toEqual(['src/app.ts']))

        fireEvent.contextMenu(tabOf('src/app.ts'), { clientX: 40, clientY: 20 })
        fireEvent.click(screen.getByRole('menuitem', { name: 'Close others' }))
        expect(tabNames()).toEqual(['src/app.ts'])
        await openedText(/const a = 1/)
    })

    test('the open tabs are kept for the session', async () => {
        const first = renderEditor({ request: { path: 'src/app.ts', id: 1 } })
        await openedText(/const a = 1/)
        first.rerenderWith({ request: { path: 'package.json', id: 2 } })
        await openedText(/"name"/)
        first.unmount()

        renderEditor()
        await openedText(/"name"/)
        expect(tabNames()).toEqual(['src/app.ts', 'package.json'])
        expect(tabOf('package.json').getAttribute('aria-selected')).toBe('true')
    })

    test('the status bar: line and column, indent, language, saved', async () => {
        renderEditor({ request: { path: 'package.json', id: 1 } })
        await openedText(/"name"/)
        const view = editorView()
        act(() => {
            view.dispatch({ selection: { anchor: view.state.doc.line(2).from + 4 } })
        })
        const bar = screen.getByTestId('editor-status-bar')
        expect(bar.textContent).toContain('Ln 2, Col 5')
        expect(bar.textContent).toContain('Spaces: 4')
        expect(bar.textContent).toContain('JSON')
        expect(bar.textContent).toContain('Saved')
    })
})

describe('first open (I8)', () => {
    test('the README opens by itself when no tab is open', async () => {
        files['readme.md'] = '# Hello'
        renderEditor()
        await openedText(/# Hello/)
        expect(tabNames()).toEqual(['readme.md'])
    })

    test('else the first changed file', async () => {
        useAppStore.setState({
            gitDiff:
                'diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,1 +1,1 @@\n-const a = 0\n+const a = 1\n',
        })
        renderEditor()
        await openedText(/const a = 1/)
        expect(tabNames()).toEqual(['src/app.ts'])
    })

    test('never over a file a link asked for', async () => {
        files['README.md'] = '# Hello'
        renderEditor({ request: { path: 'src/lib/util.ts', id: 1 } })
        await openedText(/util/)
        await waitFor(() => expect(row('README.md')).toBeTruthy())
        expect(tabNames()).toEqual(['src/lib/util.ts'])
    })
})

describe('Search view', () => {
    test('⌘⇧F opens it; results grouped by file open the file at that line', async () => {
        searchMatches = [
            { path: 'src/app.ts', line: 2, preview: 'const b = 2', matchStart: 6, matchLength: 1 },
            {
                path: 'src/app.ts',
                line: 3,
                preview: 'export { a, b }',
                matchStart: 12,
                matchLength: 1,
            },
            {
                path: 'package.json',
                line: 2,
                preview: '"name": "x"',
                matchStart: 1,
                matchLength: 1,
            },
        ]
        renderEditor()
        fireEvent.keyDown(window, { key: 'f', metaKey: true, shiftKey: true })
        const input = await screen.findByRole('textbox', { name: 'Search in files' })
        fireEvent.change(input, { target: { value: 'b' } })
        fireEvent.keyDown(input, { key: 'Enter' })
        await waitFor(() => expect(screen.getAllByTestId('search-file')).toHaveLength(2))
        expect(calls.find((call) => call.name === 'search')?.args).toEqual([
            'session-1',
            'b',
            false,
        ])
        const appGroup = screen.getAllByTestId('search-file')[0]
        expect(appGroup.textContent).toContain('2')
        expect(within(appGroup).getAllByText('b')[0].tagName).toBe('MARK')

        fireEvent.click(screen.getByRole('button', { name: 'Match case' }))
        await waitFor(() =>
            expect(calls.filter((call) => call.name === 'search').at(-1)?.args).toEqual([
                'session-1',
                'b',
                true,
            ])
        )

        fireEvent.click(screen.getByTitle('src/app.ts:3'))
        await openedText(/const a = 1/)
        const view = editorView()
        expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(3)
    })
})

describe('Explorer menu', () => {
    const openMenu = async (path: string) => {
        await waitFor(() => expect(row('src')).toBeTruthy())
        if (path.startsWith('src/') && !within(tree()).queryByTitle(path))
            fireEvent.click(row('src'))
        fireEvent.contextMenu(row(path), { clientX: 30, clientY: 30 })
        return screen.getByRole('menu')
    }

    test('New file makes it in that folder and opens it', async () => {
        renderEditor()
        await openMenu('src/app.ts')
        fireEvent.click(screen.getByRole('menuitem', { name: 'New file' }))
        const input = screen.getByRole('textbox', { name: 'File name' })
        fireEvent.change(input, { target: { value: 'b.ts' } })
        fireEvent.keyDown(input, { key: 'Enter' })
        await waitFor(() => expect(calls.find((call) => call.name === 'create')).toBeTruthy())
        expect(calls.find((call) => call.name === 'create')?.args).toEqual([
            'session-1',
            'src/b.ts',
        ])
        await waitFor(() => expect(tabNames()).toEqual(['src/b.ts']))
    })

    test('a taken name shows the error and keeps the box', async () => {
        createError = new Error('A file with this name is already there.')
        renderEditor()
        await openMenu('src/app.ts')
        fireEvent.click(screen.getByRole('menuitem', { name: 'New file' }))
        const input = screen.getByRole('textbox', { name: 'File name' })
        fireEvent.change(input, { target: { value: 'app.ts' } })
        fireEvent.keyDown(input, { key: 'Enter' })
        expect((await screen.findByRole('alert')).textContent).toBe(
            'A file with this name is already there.'
        )
        expect(screen.getByRole('textbox', { name: 'File name' })).toBeTruthy()
    })

    test('Rename renames the file and its open tab', async () => {
        renderEditor({ request: { path: 'src/app.ts', id: 1 } })
        await openedText(/const a = 1/)
        await openMenu('src/app.ts')
        fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
        const input = screen.getByRole('textbox', { name: 'File name' })
        expect((input as HTMLInputElement).value).toBe('app.ts')
        fireEvent.change(input, { target: { value: 'main.ts' } })
        fireEvent.keyDown(input, { key: 'Enter' })
        await waitFor(() => expect(tabNames()).toEqual(['src/main.ts']))
        expect(calls.find((call) => call.name === 'rename')?.args).toEqual([
            'session-1',
            'src/app.ts',
            'src/main.ts',
        ])
        await openedText(/const a = 1/)
    })

    test('Delete asks, then deletes the file and closes its tab', async () => {
        renderEditor({ request: { path: 'src/app.ts', id: 1 } })
        await openedText(/const a = 1/)
        await openMenu('src/app.ts')
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
        expect(screen.getByText('Delete app.ts?')).toBeTruthy()
        expect(calls.find((call) => call.name === 'delete')).toBeUndefined()
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
        await waitFor(() => expect(tabNames()).toEqual([]))
        expect(calls.find((call) => call.name === 'delete')?.args).toEqual([
            'session-1',
            'src/app.ts',
        ])
    })

    test('Copy path and Add to chat', async () => {
        const added: string[] = []
        renderEditor({ onAddToChat: (text) => added.push(text) })
        await openMenu('package.json')
        fireEvent.click(screen.getByRole('menuitem', { name: 'Copy path' }))
        await waitFor(() => expect(copied).toEqual(['package.json']))
        await openMenu('package.json')
        fireEvent.click(screen.getByRole('menuitem', { name: 'Add to chat' }))
        expect(added).toEqual(['Look at package.json:'])
    })

    test('paused: the last list shows greyed, only Copy path and Add to chat', async () => {
        const { rerenderWith } = renderEditor({ onResume: () => undefined })
        await waitFor(() => expect(row('src')).toBeTruthy())
        rerenderWith({ machineStatus: 'paused', onResume: () => undefined })
        expect(tree().className).toContain('opacity-60')
        expect(screen.getByText('Paused')).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy()
        fireEvent.contextMenu(row('package.json'), { clientX: 30, clientY: 30 })
        const items = screen.getAllByRole('menuitem').map((item) => item.textContent)
        expect(items).toEqual(['Copy path'])
    })
})
