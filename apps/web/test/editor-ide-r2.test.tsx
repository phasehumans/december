import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// the Editor round 1.1: find box, wrap, auto save, problems, format, pictures, markdown
// preview, folders, search with regex and replace, the command list and go to symbol
const files: Record<string, string> = {}
/** the files .gitignore leaves out, as the list route names them */
let ignoredFiles: string[] = []
const calls: { name: string; args: unknown[] }[] = []
let searchMatches: {
    path: string
    line: number
    preview: string
    matchStart: number
    matchLength: number
}[] = []
let checkProblems: unknown[] = []
let checkRan = ['typecheck']
let formatResult: { content: string } | Error = { content: '' }
let pictureError: Error | null = null
let checkDelay = 0

mock.module('../src/features/preview/api/sessionFiles', () => ({
    sessionFilesAPI: {
        getSessionFile: async (_sessionId: string, path: string) => {
            // the route answers 404 for a file that is not there (never an empty file)
            if (!(path in files)) {
                throw new Error(
                    'This file is not there. It was deleted, or it links outside the project.'
                )
            }
            return { path, content: files[path] }
        },
        listSessionFiles: async () => ({
            files: Object.keys(files).sort(),
            ignored: [...ignoredFiles],
            truncated: false,
            branch: 'feature/editor',
        }),
        saveSessionFile: async (sessionId: string, path: string, content: string) => {
            calls.push({ name: 'save', args: [sessionId, path, content] })
            files[path] = content
            return { path, size: content.length }
        },
        createSessionFile: async (sessionId: string, path: string) => {
            calls.push({ name: 'create', args: [sessionId, path] })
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
            for (const path of Object.keys(files)) {
                if (path === from || path.startsWith(`${from}/`)) {
                    files[`${to}${path.slice(from.length)}`] = files[path]
                    delete files[path]
                }
            }
            return { from, to }
        },
        searchSessionFiles: async (sessionId: string, query: string, options: unknown) => {
            calls.push({ name: 'search', args: [sessionId, query, options] })
            return { matches: searchMatches, truncated: false }
        },
        replaceInSessionFiles: async (sessionId: string, body: { replacement: string }) => {
            calls.push({ name: 'replace', args: [sessionId, body] })
            files['src/app.ts'] = files['src/app.ts'].replace(/\bb\b/g, body.replacement)
            return { files: 1, replacements: 2, paths: ['src/app.ts'] }
        },
        getSessionPicture: async (sessionId: string, path: string) => {
            calls.push({ name: 'picture', args: [sessionId, path] })
            if (pictureError) throw pictureError
            return { path, size: 2048, mime: 'image/png', base64: 'iVBORw0KGgo=' }
        },
        createSessionFolder: async (sessionId: string, path: string) => {
            calls.push({ name: 'create-folder', args: [sessionId, path] })
            return { path }
        },
        deleteSessionFolder: async (sessionId: string, path: string) => {
            calls.push({ name: 'delete-folder', args: [sessionId, path] })
            for (const file of Object.keys(files)) {
                if (file.startsWith(`${path}/`)) delete files[file]
            }
            return { path }
        },
        checkSession: async (sessionId: string) => {
            calls.push({ name: 'check', args: [sessionId] })
            if (checkDelay) await new Promise((resolve) => setTimeout(resolve, checkDelay))
            return { problems: checkProblems, ran: checkRan, truncated: false, durationMs: 5 }
        },
        formatSessionFile: async (sessionId: string, path: string, content: string) => {
            calls.push({ name: 'format', args: [sessionId, path, content] })
            if (formatResult instanceof Error) throw formatResult
            return { path, content: formatResult.content, formatter: 'prettier' }
        },
    },
}))

const { render, screen, cleanup, fireEvent, waitFor, act, within } =
    await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { EditorView } = await import('@codemirror/view')
const { EditorState } = await import('@codemirror/state')
const { javascript } = await import('@codemirror/lang-javascript')
const { getSearchQuery } = await import('@codemirror/search')
const { forEachDiagnostic } = await import('@codemirror/lint')
const { useAppStore } = await import('../src/app/store')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { EditorWorkspace, AUTO_SAVE_MS } =
    await import('../src/features/preview/components/EditorWorkspace')
const { CHECK_DELAY_MS } = await import('../src/features/preview/hooks/useEditorProblems')
const { changeBarsOfDiff } = await import('../src/features/preview/lib/editorExtensions/changeBars')
const { changedLineNumbers } = await import('../src/features/preview/lib/editorExtensions/flash')
const { indentLevels } = await import('../src/features/preview/lib/editorExtensions/indentGuides')
const { problemSource } = await import('../src/features/preview/lib/editorExtensions/problems')
const { documentSymbols } = await import('../src/features/preview/lib/editorExtensions/symbols')
const { enclosingOpenerLines } =
    await import('../src/features/preview/lib/editorExtensions/stickyHeader')
const { openTabWords } = await import('../src/features/preview/lib/editorExtensions/words')
const { groupProblems, parseLineQuery, languageName, buildEditorTree, movedPath } =
    await import('../src/features/preview/lib/editorFiles')
const { filterCommands, quickOpenMode } = await import('../src/features/preview/lib/editorCommands')
const { languageFor } = await import('../src/features/preview/lib/editorSetup')

const diffReads: number[] = []
;(sessionAPI as { getSessionDiff: unknown }).getSessionDiff = async () => {
    diffReads.push(Date.now())
    return { gitStatus: '', gitDiff: '' }
}

// CodeMirror's Mod is Cmd on a Mac and Ctrl elsewhere
const isMac = /Mac/.test(navigator.platform)
const mod = { metaKey: isMac, ctrlKey: !isMac }
const saveKey = { key: 's', keyCode: 83, ...mod }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    for (const key of Object.keys(files)) delete files[key]
    files['src/app.ts'] = 'const a = 1\nconst b = 2\nexport { a, b }'
    files['src/lib/util.ts'] = 'export const util = true\n'
    files['README.md'] = '# Title\n\nSome **bold** text\n'
    files['public/logo.png'] = ''
    calls.length = 0
    ignoredFiles = []
    diffReads.length = 0
    searchMatches = []
    checkProblems = []
    checkRan = ['typecheck']
    checkDelay = 0
    formatResult = { content: '' }
    pictureError = null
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
        client,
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

const openApp = async () => {
    const view = renderEditor({ request: { path: 'src/app.ts', id: 1 } })
    await openedText(/const a = 1/)
    return view
}

/** CA10: the content wraps (EditorView.lineWrapping is on) */
const isWrapped = () => editorView().contentDOM.classList.contains('cm-lineWrapping')
const statusBar = () => screen.getByTestId('editor-status-bar')
const tree = () => screen.getByRole('tree', { name: 'Files' })
const row = (path: string) => within(tree()).getByTitle(path)
const tabNames = () =>
    screen
        .queryAllByRole('tab')
        .filter((tab) => tab.hasAttribute('data-tab-path'))
        .map((tab) => tab.getAttribute('data-tab-path'))
const callsOf = (name: string) => calls.filter((call) => call.name === name)
const openMoreMenu = () => {
    // the ⋯ at the end of the tab bar, for the open tab
    const bar = screen.getByRole('tablist', { name: 'Open files' }).parentElement as HTMLElement
    fireEvent.click(within(bar).getByRole('button', { name: /^More for / }))
    return screen.getByRole('menu')
}

const PROBLEMS = [
    {
        path: 'src/app.ts',
        line: 2,
        column: 7,
        severity: 'error',
        message: "Type 'number' is not assignable to type 'string'.",
        source: 'tsc',
        code: 'TS2322',
    },
    {
        path: 'src/lib/util.ts',
        line: 1,
        column: 14,
        severity: 'warning',
        message: 'Unexpected any.',
        source: 'eslint',
        code: 'no-explicit-any',
    },
    {
        path: 'src/app.ts',
        line: 1,
        column: 7,
        severity: 'warning',
        message: "'a' is never reassigned.",
        source: 'eslint',
        code: 'prefer-const',
    },
]

describe('helpers', () => {
    test('change bars from diff lines: added, changed, deleted', () => {
        const bars = changeBarsOfDiff([
            { type: 'hunk', newStart: 1 },
            { type: 'context', newLine: 1 },
            { type: 'deleted' },
            { type: 'added', newLine: 2 },
            { type: 'added', newLine: 3 },
            { type: 'context', newLine: 4 },
            { type: 'added', newLine: 5 },
            { type: 'context', newLine: 6 },
            { type: 'deleted' },
            { type: 'context', newLine: 7 },
        ])
        expect(bars).toEqual({ added: [5], modified: [2, 3], deleted: [7] })
    })

    test('changed lines for the flash: only the lines that moved', () => {
        expect(changedLineNumbers('a\nb\nc\nd', 'a\nB\nc\nd')).toEqual([2])
        expect(changedLineNumbers('a\nb\nc', 'a\nx\nb\nc\ny')).toEqual([2, 5])
        expect(changedLineNumbers('a\nb', 'a\nb')).toEqual([])
        expect(changedLineNumbers('a\nb\nc', 'a\nc')).toEqual([])
    })

    test('indent levels: a blank line takes the smaller neighbour', () => {
        expect(
            indentLevels({ lines: ['a', '    b', '', '        c', 'd'], unit: 4, tabSize: 4 })
        ).toEqual([0, 1, 1, 2, 0])
        expect(indentLevels({ lines: ['\tx', '\t\ty'], unit: 4, tabSize: 4 })).toEqual([1, 2])
    })

    test('problem source, groups, line query, modes, languages, moved paths', () => {
        expect(problemSource({ source: 'tsc', code: 'TS2322' })).toBe('ts(2322)')
        expect(problemSource({ source: 'eslint', code: 'no-explicit-any' })).toBe(
            'eslint(no-explicit-any)'
        )
        expect(problemSource({ source: 'go vet', code: null })).toBe('go vet')
        const groups = groupProblems(PROBLEMS as never)
        expect(groups.map((group) => group.path)).toEqual(['src/app.ts', 'src/lib/util.ts'])
        expect(groups[0].problems.map((problem) => problem.line)).toEqual([1, 2])
        expect(parseLineQuery('12')).toEqual({ line: 12, column: 1 })
        expect(parseLineQuery(':12:4')).toEqual({ line: 12, column: 4 })
        expect(parseLineQuery('x')).toBeNull()
        expect(quickOpenMode('>fo')).toBe('commands')
        expect(quickOpenMode('@to')).toBe('symbols')
        expect(quickOpenMode(':4')).toBe('line')
        expect(quickOpenMode('app')).toBe('files')
        expect(languageName('main.go')).toBe('Go')
        expect(languageName('Dockerfile')).toBe('Dockerfile')
        expect(languageName('lib.rs')).toBe('Rust')
        for (const path of ['a.go', 'a.rs', 'a.yaml', 'a.toml', 'a.sql', 'a.sh', 'Dockerfile']) {
            expect(languageFor(path)).not.toEqual([])
        }
        for (const path of ['A.java', 'a.cpp', 'a.c', 'a.php', 'a.rb']) {
            expect(languageFor(path)).not.toEqual([])
        }
        expect(movedPath('src/a/b.ts', 'src/a', 'src/c')).toBe('src/c/b.ts')
        expect(movedPath('src/ab.ts', 'src/a', 'src/c')).toBe('src/ab.ts')
        const built = buildEditorTree(['src/a.ts'], ['src/empty'])
        expect(built[0].children.map((node) => [node.name, node.isFolder])).toEqual([
            ['empty', true],
            ['a.ts', false],
        ])
    })

    test('commands filter by a few letters', () => {
        const run = () => undefined
        const list = [
            { id: 'format', label: 'Format document', run, enabled: true },
            { id: 'fold-all', label: 'Fold all', run, enabled: true },
            { id: 'save', label: 'Save', run, enabled: true },
        ]
        expect(filterCommands(list, 'fo').map((command) => command.id)).toEqual([
            'fold-all',
            'format',
        ])
        expect(filterCommands(list, '')).toHaveLength(3)
    })

    test('go to symbol: consts, arrow functions, classes, interfaces, types', () => {
        const state = EditorState.create({
            doc: [
                "const API = 'x'",
                'const toRepo = (repo: any): GitRepo => ({ id: repo.id })',
                'export const toPullRequest = (pr: any) => pr',
                'export function listRepos() { const inner = 1; return inner }',
                'class Client { send() {} }',
                'interface Repo { id: number }',
                'type Id = string',
            ].join('\n'),
            extensions: [javascript({ typescript: true })],
        })
        const symbols = documentSymbols(state)
        expect(symbols.map((symbol) => [symbol.name, symbol.kind, symbol.line])).toEqual([
            ['API', 'const', 1],
            ['toRepo', 'function', 2],
            ['toPullRequest', 'function', 3],
            ['listRepos', 'function', 4],
            ['Client', 'class', 5],
            ['send', 'method', 5],
            ['Repo', 'interface', 6],
            ['Id', 'type', 7],
        ])
    })

    test('sticky lines: the lines that open the blocks a line is in', () => {
        const doc = [
            'const toRepo = (repo) => ({',
            '    id: repo.id,',
            '    owner: {',
            '        login: repo.login,',
            '    },',
            '})',
        ].join('\n')
        const state = EditorState.create({ doc, extensions: [javascript()] })
        expect(enclosingOpenerLines(state, state.doc.line(4).from)).toEqual([1, 3])
        expect(enclosingOpenerLines(state, state.doc.line(2).from)).toEqual([1])
        expect(enclosingOpenerLines(state, state.doc.line(1).from)).toEqual([])
    })

    test('suggestions: words of this file and the other tabs, from 2 letters', () => {
        const other = EditorState.create({ doc: 'const clearTimeoutLater = 1' }).doc
        const state = EditorState.create({ doc: 'repo.clone_url\nrepo.cl' })
        const source = openTabWords(() => [other])
        const result = source({
            state,
            pos: state.doc.length,
            explicit: false,
            matchBefore: (expr: RegExp) => {
                const line = state.doc.lineAt(state.doc.length)
                const text = line.text
                const match = new RegExp(`(?:${expr.source})$`, expr.flags).exec(text)
                return match
                    ? { from: line.from + match.index, to: state.doc.length, text: match[0] }
                    : null
            },
        } as never)
        const labels = result?.options.map((option) => option.label) ?? []
        expect(labels).toContain('clone_url')
        expect(labels).toContain('clearTimeoutLater')
        expect(labels).not.toContain('cl')
    })
})

describe('find box (CA9)', () => {
    test('⌘F opens it with the picked word; it counts, moves and replaces', async () => {
        await openApp()
        const view = editorView()
        act(() => {
            view.dispatch({ selection: { anchor: 6, head: 7 } })
        })
        fireEvent.keyDown(view.contentDOM, { key: 'f', keyCode: 70, ...mod })
        const input = (await screen.findByRole('textbox', { name: 'Find' })) as HTMLInputElement
        expect(input.value).toBe('a')
        await waitFor(() =>
            expect(screen.getByTestId('editor-find-count').textContent).toBe('1 of 2')
        )
        expect(getSearchQuery(view.state).search).toBe('a')

        fireEvent.change(input, { target: { value: 'b' } })
        await waitFor(() =>
            expect(screen.getByTestId('editor-find-count').textContent).toBe('1 of 2')
        )
        fireEvent.keyDown(input, { key: 'Enter' })
        await waitFor(() =>
            expect(screen.getByTestId('editor-find-count').textContent).toBe('2 of 2')
        )

        // whole word and regex
        fireEvent.change(input, { target: { value: 'const \\w' } })
        await waitFor(() =>
            expect(screen.getByTestId('editor-find-count').textContent).toBe('No results')
        )
        fireEvent.click(
            within(screen.getByTestId('editor-find')).getByRole('button', { name: 'Regex' })
        )
        await waitFor(() =>
            expect(screen.getByTestId('editor-find-count').textContent).toMatch(/of 2$/)
        )
        fireEvent.click(
            within(screen.getByTestId('editor-find')).getByRole('button', { name: 'Regex' })
        )
        fireEvent.change(input, { target: { value: 'b' } })

        // replace all
        const box = within(screen.getByTestId('editor-find'))
        fireEvent.click(box.getByRole('button', { name: 'Show replace' }))
        fireEvent.change(box.getByRole('textbox', { name: 'Replace' }), {
            target: { value: 'beta' },
        })
        fireEvent.click(box.getByRole('button', { name: 'Replace all' }))
        await waitFor(() =>
            expect(view.state.doc.toString()).toBe(
                'const a = 1\nconst beta = 2\nexport { a, beta }'
            )
        )

        // Esc closes it
        fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find' }), { key: 'Escape' })
        await waitFor(() => expect(screen.queryByTestId('editor-find')).toBeNull())
    })

    test('⌘⌥F opens it with the Replace row', async () => {
        await openApp()
        fireEvent.keyDown(editorView().contentDOM, { key: 'f', keyCode: 70, altKey: true, ...mod })
        const box = within(await screen.findByTestId('editor-find'))
        expect(box.getByRole('textbox', { name: 'Replace' })).toBeTruthy()
    })
})

describe('word wrap (CA10) and auto save (FL6)', () => {
    test('⌥Z toggles wrap per tab; Wrap shows in the status bar; markdown wraps at first', async () => {
        await openApp()
        const view = editorView()
        expect(isWrapped()).toBe(false)
        expect(statusBar().textContent).not.toContain('Wrap')
        fireEvent.keyDown(view.contentDOM, { key: 'z', keyCode: 90, altKey: true })
        await waitFor(() => expect(isWrapped()).toBe(true))
        expect(screen.getByTestId('editor-wrap')).toBeTruthy()

        // the ⋯ menu row turns it off again
        const menu = openMoreMenu()
        fireEvent.click(within(menu).getByRole('menuitemcheckbox', { name: /Word wrap/ }))
        await waitFor(() => expect(isWrapped()).toBe(false))

        fireEvent.keyDown(window, { key: 'p', metaKey: true })
        const input = screen.getByPlaceholderText('Go to file')
        fireEvent.change(input, { target: { value: 'README' } })
        fireEvent.keyDown(input, { key: 'Enter' })
        await openedText(/# Title/)
        expect(isWrapped()).toBe(true)
        expect(screen.getByTestId('editor-wrap')).toBeTruthy()
    })

    test('auto save: off at first; on, it saves 1 s after the typing stops', async () => {
        await openApp()
        act(() => {
            editorView().dispatch({ changes: { from: 0, insert: '// x\n' } })
        })
        await sleep(AUTO_SAVE_MS + 200)
        expect(callsOf('save')).toHaveLength(0)

        const menu = openMoreMenu()
        const autoSave = within(menu).getByRole('menuitemcheckbox', { name: /Auto save/ })
        expect(autoSave.getAttribute('aria-checked')).toBe('false')
        fireEvent.click(autoSave)
        expect(window.localStorage.getItem('december:editor-auto-save')).toBe('1')

        act(() => {
            editorView().dispatch({ changes: { from: 0, insert: 'a' } })
        })
        await sleep(AUTO_SAVE_MS / 2)
        act(() => {
            editorView().dispatch({ changes: { from: 0, insert: 'b' } })
        })
        await sleep(AUTO_SAVE_MS / 2 + 100)
        // the second edit moved the save on
        expect(callsOf('save')).toHaveLength(0)
        await waitFor(() => expect(callsOf('save')).toHaveLength(1), { timeout: 2000 })
        expect(callsOf('save')[0].args[2]).toBe('ba// x\nconst a = 1\nconst b = 2\nexport { a, b }')
        await waitFor(() => expect(statusBar().textContent).toContain('Saved'))
    }, 20000)

    test('auto save never saves a paused, read only file', async () => {
        window.localStorage.setItem('december:editor-auto-save', '1')
        const { rerenderWith } = await openApp()
        rerenderWith({ machineStatus: 'paused' })
        await waitFor(() => expect(editorView().state.readOnly).toBe(true))
        act(() => {
            editorView().dispatch({ changes: { from: 0, insert: 'x' } })
        })
        await sleep(AUTO_SAVE_MS + 200)
        expect(callsOf('save')).toHaveLength(0)
    }, 20000)
})

describe('problems (LS2, LY1, LY5)', () => {
    test('a save asks for a check 1.5 s later, once for saves close together', async () => {
        checkProblems = PROBLEMS
        await openApp()
        const view = editorView()
        act(() => {
            view.dispatch({ changes: { from: 0, insert: '1' } })
        })
        fireEvent.keyDown(view.contentDOM, saveKey)
        await waitFor(() => expect(callsOf('save')).toHaveLength(1))
        await sleep(CHECK_DELAY_MS / 2)
        act(() => {
            view.dispatch({ changes: { from: 0, insert: '2' } })
        })
        fireEvent.keyDown(view.contentDOM, saveKey)
        await waitFor(() => expect(callsOf('save')).toHaveLength(2))
        await sleep(CHECK_DELAY_MS / 2 + 100)
        expect(callsOf('check')).toHaveLength(0)
        await waitFor(() => expect(callsOf('check')).toHaveLength(1), { timeout: 2500 })
        // the change bars follow: the diff is read again after a save
        await waitFor(() => expect(diffReads.length).toBeGreaterThan(0))

        // errors open the panel by itself; rows grouped by file, the counts in the status bar
        const panel = await screen.findByTestId('problems-panel')
        const groups = within(panel).getAllByTestId('problems-file')
        expect(groups.map((group) => group.textContent)).toEqual([
            expect.stringContaining('app.ts'),
            expect.stringContaining('util.ts'),
        ])
        expect(groups[0].textContent).toContain('2')
        const rows = within(panel).getAllByTestId('problem-row')
        expect(rows[0].textContent).toContain('eslint(prefer-const) [1, 7]')
        expect(rows[1].textContent).toContain('ts(2322) [2, 7]')
        expect(screen.getByTestId('editor-problem-counts').getAttribute('aria-label')).toBe(
            '1 errors, 2 warnings'
        )
        expect(screen.getByTestId('editor-branch').textContent).toBe('feature/editor')

        // the open file's problems are in the editor
        const found: string[] = []
        forEachDiagnostic(editorView().state, (diagnostic) => found.push(diagnostic.severity))
        expect(found.sort()).toEqual(['error', 'warning'])

        // a click opens the file there
        fireEvent.click(rows[2])
        await openedText(/export const util = true/)
        const util = editorView()
        const head = util.state.selection.main.head
        expect(util.state.doc.lineAt(head).number).toBe(1)
        expect(head - util.state.doc.lineAt(head).from + 1).toBe(14)

        // the counts toggle the panel, ⌘⇧M too
        fireEvent.click(screen.getByTestId('editor-problem-counts'))
        expect(screen.queryByTestId('problems-panel')).toBeNull()
        fireEvent.keyDown(window, { key: 'm', metaKey: true, shiftKey: true })
        expect(screen.getByTestId('problems-panel')).toBeTruthy()
    }, 20000)

    test('a check asked for during a check runs once after it', async () => {
        checkDelay = 600
        await openApp()
        fireEvent.keyDown(window, { key: 'm', metaKey: true, shiftKey: true })
        fireEvent.click(screen.getByRole('button', { name: 'Check' }))
        await sleep(100)
        expect(callsOf('check')).toHaveLength(1)
        expect(screen.getByText('Checking…')).toBeTruthy()
        expect((screen.getByRole('button', { name: 'Check' }) as HTMLButtonElement).disabled).toBe(
            true
        )
        // the command list asks twice more: one more run after this one, not two
        for (let i = 0; i < 2; i += 1) {
            fireEvent.keyDown(window, { key: 'p', metaKey: true, shiftKey: true })
            const input = screen.getByRole('textbox', { name: 'Commands' })
            fireEvent.change(input, { target: { value: '>run check' } })
            fireEvent.keyDown(input, { key: 'Enter' })
        }
        expect(callsOf('check')).toHaveLength(1)
        // plain sleeps here: a waitFor that ends just as the second run starts hangs happy-dom
        await sleep(800)
        expect(callsOf('check')).toHaveLength(2)
        await sleep(900)
        expect(screen.queryByText('Checking…')).toBeNull()
        expect(screen.getByText('No problems')).toBeTruthy()
        expect(callsOf('check')).toHaveLength(2)
    }, 20000)

    test('no checks in the project: one grey line; warnings only do not open the panel', async () => {
        checkRan = []
        await openApp()
        fireEvent.keyDown(window, { key: 'm', metaKey: true, shiftKey: true })
        fireEvent.click(screen.getByRole('button', { name: 'Check' }))
        expect(await screen.findByText('No typecheck or lint found')).toBeTruthy()
    })
})

describe('format (LS4)', () => {
    test('⇧⌥F puts the formatted text in, undoable; a refusal shows in the status bar', async () => {
        await openApp()
        formatResult = { content: 'const a = 1;\nconst b = 2;\nexport { a, b };\n' }
        const view = editorView()
        fireEvent.keyDown(view.contentDOM, {
            key: 'F',
            keyCode: 70,
            altKey: true,
            shiftKey: true,
        })
        await waitFor(() =>
            expect(editorView().state.doc.toString()).toBe(
                'const a = 1;\nconst b = 2;\nexport { a, b };\n'
            )
        )
        expect(callsOf('format')[0].args).toEqual([
            'session-1',
            'src/app.ts',
            'const a = 1\nconst b = 2\nexport { a, b }',
        ])
        expect(statusBar().textContent).toContain('Unsaved')

        formatResult = new Error('No formatter for this file')
        const menu = openMoreMenu()
        fireEvent.click(within(menu).getByRole('menuitem', { name: /Format document/ }))
        await waitFor(() =>
            expect(within(statusBar()).getByRole('alert').textContent).toBe(
                'No formatter for this file'
            )
        )
    })

    test('paused: the row is greyed', async () => {
        const { rerenderWith } = await openApp()
        rerenderWith({ machineStatus: 'paused' })
        await waitFor(() => expect(editorView().state.readOnly).toBe(true))
        const menu = openMoreMenu()
        expect(
            (within(menu).getByRole('menuitem', { name: /Format document/ }) as HTMLButtonElement)
                .disabled
        ).toBe(true)
    })
})

describe('pictures (FL1) and markdown preview (FL2)', () => {
    test('a png opens as a picture with its size; no text is read', async () => {
        renderEditor({ request: { path: 'public/logo.png', id: 1 } })
        const image = await screen.findByTestId('editor-image')
        const img = within(image).getByRole('img') as HTMLImageElement
        expect(img.src).toBe('data:image/png;base64,iVBORw0KGgo=')
        expect(screen.getByTestId('editor-image-size').textContent).toContain('2 KB')
        expect(callsOf('picture')[0].args).toEqual(['session-1', 'public/logo.png'])
        expect(statusBar().textContent).not.toContain('Ln ')
    })

    test('a picture that can not be read says so', async () => {
        pictureError = new Error('The picture is over 5 MB')
        renderEditor({ request: { path: 'public/logo.png', id: 1 } })
        expect(await screen.findByText('This file can not be shown')).toBeTruthy()
    })

    test('an svg switches between Text and Picture', async () => {
        files['icon.svg'] = '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
        renderEditor({ request: { path: 'icon.svg', id: 1 } })
        await screen.findByTestId('editor-image')
        fireEvent.click(screen.getByRole('button', { name: 'Text' }))
        await openedText(/<svg/)
        fireEvent.click(screen.getByRole('button', { name: 'Picture' }))
        expect(await screen.findByTestId('editor-image')).toBeTruthy()
        expect(screen.getByTestId('editor-host').classList.contains('hidden')).toBe(true)
    })

    test('Preview shows a markdown tab rendered, and back to text', async () => {
        renderEditor({ request: { path: 'README.md', id: 1 } })
        await openedText(/# Title/)
        fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
        const preview = await screen.findByTestId('editor-markdown-preview')
        expect(within(preview).getByText('Title')).toBeTruthy()
        expect(within(preview).getByText('bold').tagName).toBe('STRONG')
        expect(screen.getByTestId('editor-host').classList.contains('hidden')).toBe(true)
        fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
        await openedText(/# Title/)
        expect(screen.queryByTestId('editor-markdown-preview')).toBeNull()
    })
})

describe('folders (FL3)', () => {
    const openMenu = async (path: string) => {
        await waitFor(() => expect(row('src')).toBeTruthy())
        fireEvent.contextMenu(row(path), { clientX: 30, clientY: 30 })
        return screen.getByRole('menu')
    }

    test('New folder makes it, shows it empty, and a file can go in it', async () => {
        renderEditor()
        await openMenu('src')
        fireEvent.click(screen.getByRole('menuitem', { name: 'New folder' }))
        const input = screen.getByRole('textbox', { name: 'Folder name' })
        fireEvent.change(input, { target: { value: 'parts' } })
        fireEvent.keyDown(input, { key: 'Enter' })
        await waitFor(() =>
            expect(callsOf('create-folder')[0]?.args).toEqual(['session-1', 'src/parts'])
        )
        await waitFor(() => expect(row('src/parts')).toBeTruthy())
        expect(row('src/parts').getAttribute('aria-expanded')).toBe('true')
    })

    test('the Explorer header is the Files heading and its hide icon: no other buttons, no Search', async () => {
        renderEditor()
        await waitFor(() => expect(row('src')).toBeTruthy())
        const sidebar = screen.getByTestId('editor-sidebar')
        expect(within(sidebar).getByText('Files')).toBeTruthy()
        for (const name of ['New file', 'New folder', 'Refresh', 'Collapse all', 'Search']) {
            expect(within(sidebar).queryByRole('button', { name })).toBeNull()
        }
        expect(screen.queryByTestId('editor-sidebar-switch')).toBeNull()
        expect(screen.queryByTestId('explorer-actions')).toBeNull()
        // ⌘⇧F no longer opens a search
        fireEvent.keyDown(window, { key: 'f', metaKey: true, shiftKey: true })
        expect(screen.queryByRole('textbox', { name: 'Search in files' })).toBeNull()
    })
    test('Rename moves the folder and its open tabs', async () => {
        renderEditor({ request: { path: 'src/lib/util.ts', id: 1 } })
        await openedText(/export const util/)
        await openMenu('src/lib')
        fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
        const input = screen.getByRole('textbox', { name: 'Folder name' })
        fireEvent.change(input, { target: { value: 'shared' } })
        fireEvent.keyDown(input, { key: 'Enter' })
        await waitFor(() => expect(tabNames()).toEqual(['src/shared/util.ts']))
        expect(callsOf('rename')[0].args).toEqual(['session-1', 'src/lib', 'src/shared'])
        await openedText(/export const util/)
    })

    test('Delete asks (everything in it goes), then deletes it and closes its tabs', async () => {
        renderEditor({ request: { path: 'src/lib/util.ts', id: 1 } })
        await openedText(/export const util/)
        await openMenu('src/lib')
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
        expect(screen.getByText('Delete lib')).toBeTruthy()
        expect(screen.getByText(/everything in it/)).toBeTruthy()
        expect(callsOf('delete-folder')).toHaveLength(0)
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
        await waitFor(() => expect(tabNames()).toEqual([]))
        expect(callsOf('delete-folder')[0].args).toEqual(['session-1', 'src/lib'])
    })

    test('Delete closes every open tab in the folder, and shows a tab that stays', async () => {
        files['src/lib/more.ts'] = 'export const more = 1\n'
        const { rerenderWith } = renderEditor({ request: { path: 'src/lib/util.ts', id: 1 } })
        await openedText(/export const util/)
        rerenderWith({ request: { path: 'src/app.ts', id: 2 } })
        await openedText(/const a = 1/)
        rerenderWith({ request: { path: 'src/lib/more.ts', id: 3 } })
        await openedText(/export const more/)
        await waitFor(() => expect(tabNames()).toHaveLength(3))
        await openMenu('src/lib')
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
        await waitFor(() => expect(tabNames()).toEqual(['src/app.ts']))
        await openedText(/const a = 1/)
    })
})

describe('command list (LY3), go to symbol (LS3), go to line (LY5)', () => {
    test('⌘⇧P lists commands without keys (K3-A, S4-B); Enter runs one', async () => {
        await openApp()
        fireEvent.keyDown(window, { key: 'p', metaKey: true, shiftKey: true })
        const input = screen.getByRole('textbox', { name: 'Commands' }) as HTMLInputElement
        expect(input.value).toBe('>')
        expect(screen.getByText('Format document')).toBeTruthy()
        expect(screen.queryByText('⇧⌥F')).toBeNull()
        expect(screen.queryByText('Fold all')).toBeNull()
        expect(screen.queryByText('Add cursor above')).toBeNull()
        fireEvent.change(input, { target: { value: '>word wrap' } })
        fireEvent.keyDown(input, { key: 'Enter' })
        await waitFor(() => expect(isWrapped()).toBe(true))
        expect(screen.queryByRole('dialog')).toBeNull()
    })

    test('typing > in ⌘P shows the commands', async () => {
        await openApp()
        fireEvent.keyDown(window, { key: 'p', metaKey: true })
        const input = screen.getByPlaceholderText('Go to file')
        fireEvent.change(input, { target: { value: '>problems' } })
        expect(screen.getByRole('dialog', { name: 'Commands' })).toBeTruthy()
        fireEvent.keyDown(input, { key: 'Enter' })
        expect(screen.getByTestId('problems-panel')).toBeTruthy()
    })

    test('⌘⇧O lists the symbols; Enter goes there', async () => {
        files['src/git.ts'] = [
            "const API = 'x'",
            '',
            'const toRepo = (repo: any) => ({ id: repo.id })',
            'const toPullRequest = (pr: any) => pr',
        ].join('\n')
        renderEditor({ request: { path: 'src/git.ts', id: 1 } })
        await openedText(/toRepo/)
        fireEvent.keyDown(window, { key: 'o', metaKey: true, shiftKey: true })
        const input = screen.getByRole('textbox', { name: 'Go to symbol' })
        fireEvent.change(input, { target: { value: '@toRe' } })
        const dialog = screen.getByRole('dialog', { name: 'Go to symbol' })
        const first = within(dialog).getAllByRole('button')[0]
        expect(first.textContent).toContain('toRepo')
        expect(first.textContent).toContain('function')
        fireEvent.keyDown(input, { key: 'Enter' })
        const view = editorView()
        await waitFor(() =>
            expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(3)
        )
    })

    test('the Ln, Col button opens Go to line; line:col goes there', async () => {
        await openApp()
        fireEvent.click(screen.getByRole('button', { name: /^Ln 1, Col 1/ }))
        const input = screen.getByRole('textbox', { name: 'Go to line' })
        fireEvent.change(input, { target: { value: ':3:10' } })
        expect(screen.getByText('Go to line 3, column 10')).toBeTruthy()
        fireEvent.keyDown(input, { key: 'Enter' })
        await waitFor(() => expect(statusBar().textContent).toContain('Ln 3, Col 10'))
    })
})

describe('the editor itself', () => {
    test('closing brackets, multiple cursors, the gutters and the ruler are on', async () => {
        await openApp()
        const view = editorView()
        expect(view.state.facet(EditorState.allowMultipleSelections)).toBe(true)
        const dom = view.dom
        expect(dom.querySelector('.cm-change-gutter')).toBeTruthy()
        expect(dom.querySelector('.cm-foldGutter')).toBeTruthy()
        expect(dom.querySelector('[data-testid="editor-ruler"]')).toBeTruthy()
        // a typed ( closes itself
        act(() => {
            view.dispatch({ selection: { anchor: view.state.doc.length } })
        })
        const handled = view.state
            .facet(EditorView.inputHandler)
            .some((handler) =>
                handler(view, view.state.doc.length, view.state.doc.length, '(', () =>
                    view.state.update({})
                )
            )
        expect(handled).toBe(true)
        expect(view.state.doc.toString().endsWith('()')).toBe(true)
    })

    test('change bars come from the diff of the open file', async () => {
        useAppStore.setState({
            gitDiff: [
                'diff --git a/src/app.ts b/src/app.ts',
                '--- a/src/app.ts',
                '+++ b/src/app.ts',
                '@@ -1,2 +1,3 @@',
                ' const a = 1',
                '-const b = 3',
                '+const b = 2',
                '+export { a, b }',
                '',
            ].join('\n'),
        })
        await openApp()
        await waitFor(() =>
            expect(editorView().dom.querySelectorAll('.cm-change-modified').length).toBe(2)
        )
    })

    test("December's reload flashes the changed lines", async () => {
        const { rerenderWith } = await openApp()
        files['src/app.ts'] = 'const a = 1\nconst b = 22\nexport { a, b }'
        useAppStore.setState({
            gitDiff: [
                'diff --git a/src/app.ts b/src/app.ts',
                '--- a/src/app.ts',
                '+++ b/src/app.ts',
                '@@ -1,1 +1,1 @@',
                '-x',
                '+y',
                '',
            ].join('\n'),
        })
        rerenderWith({})
        await openedText(/const b = 22/)
        await waitFor(() =>
            expect(editorView().dom.querySelectorAll('.cm-december-flash').length).toBe(1)
        )
        expect(statusBar().textContent).toContain('Saved')
    })
})

describe('phone (PH1)', () => {
    test('one file, wrap on, no ruler or fold arrows; Preview and pictures work', async () => {
        const pageMatchMedia = window.matchMedia
        window.matchMedia = ((query: string) => ({
            matches: query.includes('max-width'),
            media: query,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
        })) as unknown as typeof window.matchMedia
        try {
            const { rerenderWith } = renderEditor({ request: { path: 'src/app.ts', id: 1 } })
            await openedText(/const a = 1/)
            const view = editorView()
            expect(isWrapped()).toBe(true)
            expect(view.dom.querySelector('[data-testid="editor-ruler"]')).toBeNull()
            expect(view.dom.querySelector('.cm-foldGutter')).toBeNull()
            fireEvent.click(screen.getByRole('button', { name: 'Show files' }))
            await waitFor(() => expect(tree()).toBeTruthy())
            fireEvent.click(screen.getByRole('button', { name: 'Hide files' }))
            expect(screen.queryByRole('tree', { name: 'Files' })).toBeNull()
            rerenderWith({ request: { path: 'README.md', id: 2 } })
            await openedText(/# Title/)
            fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
            expect(await screen.findByTestId('editor-markdown-preview')).toBeTruthy()
            rerenderWith({ request: { path: 'public/logo.png', id: 3 } })
            expect(await screen.findByTestId('editor-image')).toBeTruthy()
        } finally {
            window.matchMedia = pageMatchMedia
        }
    })
})

describe('the look (round 2: U2-U10)', () => {
    const runCheck = async () => {
        fireEvent.keyDown(window, { key: 'm', metaKey: true, shiftKey: true })
        fireEvent.click(
            within(screen.getByTestId('problems-panel')).getByRole('button', { name: 'Check' })
        )
        await waitFor(() => expect(callsOf('check').length).toBeGreaterThan(0))
    }

    test('U8: a count of 0 is hidden, and nothing shows when both are 0', async () => {
        checkProblems = PROBLEMS.filter((problem) => problem.severity === 'warning')
        await openApp()
        await runCheck()
        const counts = await screen.findByTestId('editor-problem-counts')
        expect(counts.getAttribute('aria-label')).toBe('0 errors, 2 warnings')
        expect(within(counts).queryByTestId('editor-error-count')).toBeNull()
        expect(within(counts).getByTestId('editor-warning-count').textContent).toContain('2')

        checkProblems = []
        fireEvent.click(
            within(screen.getByTestId('problems-panel')).getByRole('button', { name: 'Check' })
        )
        await waitFor(() => expect(screen.getByText('No problems')).toBeTruthy())
        expect(screen.queryByTestId('editor-problem-counts')).toBeNull()
    })

    test('U8: the right side runs Ln/Col, then save; a preview has no cursor', async () => {
        await openApp()
        const text = statusBar().textContent ?? ''
        expect(text).not.toContain('Spaces')
        expect(text).not.toContain('TypeScript')
        const order = ['Ln 1, Col 1', 'Saved'].map((part) => text.indexOf(part))
        expect(order.every((at) => at >= 0)).toBe(true)
        expect([...order].sort((a, b) => a - b)).toEqual(order)
        expect(screen.getByTestId('editor-branch').textContent).toBe('feature/editor')
        expect(text.indexOf('feature/editor')).toBeLessThan(order[0])

        fireEvent.keyDown(window, { key: 'p', metaKey: true })
        const input = screen.getByPlaceholderText('Go to file')
        fireEvent.change(input, { target: { value: 'README' } })
        fireEvent.keyDown(input, { key: 'Enter' })
        await openedText(/# Title/)
        fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
        await screen.findByTestId('editor-markdown-preview')
        expect(statusBar().textContent).not.toContain('Ln ')
        expect(statusBar().textContent).not.toContain('Markdown')
    })

    test('S1-B: no path row, the tab holds the path', async () => {
        await openApp()
        expect(screen.queryByRole('navigation', { name: 'Path' })).toBeNull()
        expect(screen.getByRole('tab', { name: /app\.ts/ }).getAttribute('title')).toBe(
            'src/app.ts'
        )
    })

    test('U2 + U10: pills scroll sideways; the picked tab scrolls into view; the edge fades', async () => {
        const scrolled: string[] = []
        const proto = HTMLElement.prototype as { scrollIntoView?: unknown }
        // the method lives on Element: putting it "back" on HTMLElement would leave a copy
        // there that hides what later test files put on Element.prototype
        const hadOwn = Object.prototype.hasOwnProperty.call(proto, 'scrollIntoView')
        const before = proto.scrollIntoView
        proto.scrollIntoView = function (this: HTMLElement) {
            if (this.dataset.tabPath) scrolled.push(this.dataset.tabPath)
        }
        try {
            await openApp()
            fireEvent.keyDown(window, { key: 'p', metaKey: true })
            const input = screen.getByPlaceholderText('Go to file')
            fireEvent.change(input, { target: { value: 'util' } })
            fireEvent.keyDown(input, { key: 'Enter' })
            await openedText(/export const util/)
            expect(scrolled.at(-1)).toBe('src/lib/util.ts')
            fireEvent.click(screen.getByRole('tab', { name: /app\.ts/ }))
            await waitFor(() => expect(scrolled.at(-1)).toBe('src/app.ts'))

            // no lines: the tab row has no border, tabs have none between them
            const strip = screen.getByRole('tablist', { name: 'Open files' })
            expect((strip.parentElement as HTMLElement).className).not.toContain('border')
            for (const tab of within(strip).getAllByRole('tab')) {
                expect(tab.className).not.toContain('border')
                expect(tab.className).toContain('rounded-md')
            }

            // more tabs than room: the wheel moves the row sideways and the edge fades
            Object.defineProperty(strip, 'scrollWidth', { configurable: true, value: 900 })
            Object.defineProperty(strip, 'clientWidth', { configurable: true, value: 300 })
            strip.scrollLeft = 0
            fireEvent.scroll(strip)
            await waitFor(() => expect(strip.getAttribute('data-more')).toBe('true'))
            const wheel = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })
            strip.dispatchEvent(wheel)
            expect(wheel.defaultPrevented).toBe(true)
            expect(strip.scrollLeft).toBe(120)
            strip.scrollLeft = 600
            fireEvent.scroll(strip)
            await waitFor(() => expect(strip.getAttribute('data-more')).toBeNull())
        } finally {
            if (hadOwn) proto.scrollIntoView = before
            else delete proto.scrollIntoView
        }
    })
})

describe('round 3: simpler, no key labels, paused drawing (K, P, S, L)', () => {
    test('K1-A: no ⌘P pill; K2-A + S3-B: ⋯ has four rows with no keys', async () => {
        await openApp()
        expect(screen.queryByText('⌘P')).toBeNull()
        const menu = openMoreMenu()
        const items = Array.from(menu.querySelectorAll('[role^="menuitem"]')).map((item) =>
            item.textContent?.trim()
        )
        expect(items).toEqual(['Format document', 'Word wrap', 'Auto save', 'Copy path'])
        expect(menu.textContent).not.toContain('⌥')
    })

    test('S3-B: a right-click on a tab still has Close and Close others', async () => {
        await openApp()
        fireEvent.contextMenu(screen.getByRole('tab', { name: /app\.ts/ }), {
            clientX: 40,
            clientY: 40,
        })
        const items = within(screen.getByRole('menu'))
            .getAllByRole('menuitem')
            .map((item) => item.textContent?.trim())
        expect(items).toContain('Close')
        expect(items).toContain('Close others')
    })

    test('K4-A: hover text has no keys', async () => {
        await openApp()
        const titles = Array.from(document.querySelectorAll('[title]')).map(
            (element) => element.getAttribute('title') ?? ''
        )
        expect(titles.some((title) => /[⌘⌃⌥⇧]/.test(title))).toBe(false)
    })

    test('L1-B: a TypeScript file has its TS mark in the tab and the Explorer', async () => {
        await openApp()
        const tab = screen.getByRole('tab', { name: /app\.ts/ })
        expect(within(tab).getByTestId('file-mark').textContent).toBe('TS')
        await waitFor(() => expect(row('src/app.ts')).toBeTruthy())
        expect(within(row('src/app.ts')).getByTestId('file-mark').textContent).toBe('TS')
        expect(within(row('README.md')).getByTestId('file-mark').textContent).toBe('M↓')
    })

    test('P1-A + P4-A + P5-A: paused covers the tab; unsaved text and cursor are there after', async () => {
        const { rerenderWith } = await openApp()
        const view = editorView()
        act(() => {
            view.dispatch({
                changes: { from: 0, insert: '// note\n' },
                selection: { anchor: 12 },
            })
        })
        rerenderWith({ machineStatus: 'paused', onResume: () => undefined })
        const cover = screen.getByTestId('editor-cover')
        expect(within(cover).getByText('The computer is paused')).toBeTruthy()
        expect(within(cover).getByRole('button', { name: 'Resume' })).toBeTruthy()
        // ⌘P does nothing under the drawing
        fireEvent.keyDown(window, { key: 'p', metaKey: true })
        expect(screen.queryByPlaceholderText('Go to file')).toBeNull()

        rerenderWith({ machineStatus: 'paused', onResume: () => undefined, isResuming: true })
        expect(within(screen.getByTestId('editor-cover')).getByText('Resuming…')).toBeTruthy()
        rerenderWith({ machineStatus: 'starting' })
        expect(screen.getByText('Starting the computer…')).toBeTruthy()
        rerenderWith({ machineStatus: 'ready' })
        expect(screen.queryByTestId('editor-cover')).toBeNull()
        expect(editorView()).toBe(view)
        expect(view.state.doc.toString().startsWith('// note\n')).toBe(true)
        expect(view.state.selection.main.head).toBe(12)
        expect(screen.getByTestId('editor-unsaved')).toBeTruthy()
    })

    test('L2-B: no file open shows the editor drawing and Open a file', async () => {
        renderEditor({ machineStatus: 'ready' })
        // README opens by itself on a first visit; close it to see the empty state
        await openedText(/# Title/)
        fireEvent.click(screen.getByRole('button', { name: 'Close README.md' }))
        expect(await screen.findByText('No file open')).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Open a file' })).toBeTruthy()
    })
})

describe('the Editor follows the machine (files not shown, 2026-12-14)', () => {
    const newFileDiff = [
        'diff --git a/src/new.ts b/src/new.ts',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/src/new.ts',
        '@@ -0,0 +1 @@',
        '+export const made = true',
        '',
    ].join('\n')

    test('a file December makes shows in the list without a reload', async () => {
        await openApp()
        await waitFor(() => expect(row('src')).toBeTruthy())
        files['src/new.ts'] = 'export const made = true\n'
        act(() => useAppStore.setState({ gitDiff: newFileDiff }))
        await waitFor(() => expect(within(tree()).queryByTitle('src/new.ts')).toBeTruthy(), {
            timeout: 3000,
        })
    })

    test('the tab shows again: the open file is read again when it has no unsaved text', async () => {
        const { rerenderWith } = await openApp()
        rerenderWith({ request: { path: 'src/app.ts', id: 1 }, isVisible: false })
        files['src/app.ts'] = 'const a = 1\nconst b = 2\nconst c = 3\nexport { a, b, c }'
        rerenderWith({ request: { path: 'src/app.ts', id: 1 }, isVisible: true })
        await openedText(/const c = 3/)
    })

    test('a file that is not there says so, it is not shown empty', async () => {
        renderEditor({ request: { path: 'src/gone.ts', id: 1 } })
        // review R10: the title and "Try again" of the other tabs, and the reason of the
        // server under the title
        const reason = await screen.findByText(
            'This file is not there. It was deleted, or it links outside the project.',
            undefined,
            { timeout: 3000 }
        )
        const state = reason.closest('[data-testid="workspace-empty-state"]') as HTMLElement
        expect(within(state).getByText('Could not load the file')).toBeTruthy()
        expect(within(state).getByRole('button', { name: 'Try again' })).toBeTruthy()
    })
})

describe('ignored files (2026-12-14)', () => {
    test('.env and dist/ show greyed; a folder of only ignored files is greyed too', async () => {
        files['.env'] = 'SECRET=1\n'
        files['dist/out.js'] = 'built\n'
        ignoredFiles = ['.env', 'dist/out.js']
        renderEditor()
        await waitFor(() => expect(row('.env')).toBeTruthy())
        expect(row('.env').className).toContain('text-[#5E5D5C]')
        expect(row('dist').className).toContain('text-[#5E5D5C]')
        expect(row('src').className).not.toContain('text-[#5E5D5C]')
        fireEvent.click(row('.env'))
        await openedText(/SECRET=1/)
    })
})
