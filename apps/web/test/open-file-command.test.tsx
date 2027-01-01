import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const files: Record<string, string> = {}
const saves: { sessionId: string; path: string; content: string }[] = []
let saveError: Error | null = null

mock.module('../src/features/preview/api/sessionFiles', () => ({
    sessionFilesAPI: {
        getSessionFile: async (_sessionId: string, path: string) => ({
            path,
            content: files[path] ?? '',
        }),
        listSessionFiles: async () => ({ files: Object.keys(files).sort(), truncated: false }),
        saveSessionFile: async (sessionId: string, path: string, content: string) => {
            if (saveError) throw saveError
            saves.push({ sessionId, path, content })
            files[path] = content
            return { path, size: content.length }
        },
    },
}))

const { render, screen, cleanup, fireEvent, waitFor, act } = await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { EditorView } = await import('@codemirror/view')
const { useAppStore } = await import('../src/app/store')
const { onPromptSendRequest } = await import('../src/features/chat/lib/promptRequest')
const { EditorWorkspace } = await import('../src/features/preview/components/EditorWorkspace')
const {
    clearWorkspaceTabRequest,
    peekWorkspaceFileLine,
    peekWorkspaceFilePath,
    peekWorkspaceTabRequest,
    requestWorkspaceFile,
} = await import('../src/features/preview/lib/workspaceTabRequest')
const { buildEditorTree, lineReference, parentFolders, quickOpenResults, scoreFilePath } =
    await import('../src/features/preview/lib/editorFiles')

beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    for (const key of Object.keys(files)) delete files[key]
    files['src/app.ts'] = 'const a = 1\nconst b = 2\nexport { a, b }'
    files['src/lib/util.ts'] = 'export const util = true'
    saves.length = 0
    saveError = null
    useAppStore.setState({ gitDiff: null, messages: [] })
})

afterEach(() => {
    cleanup()
    clearWorkspaceTabRequest()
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

// CodeMirror's Mod is Cmd on a Mac and Ctrl elsewhere
const isMac = /Mac/.test(navigator.platform)
const saveKey = { key: 's', keyCode: 83, metaKey: isMac, ctrlKey: !isMac }

const openedText = async (text: RegExp) =>
    waitFor(() => {
        expect(editorView().state.doc.toString()).toMatch(text)
        // the editor shows once its file is in
        expect(screen.getByTestId('editor-host').classList.contains('hidden')).toBe(false)
    })

describe('open a file in the workspace', () => {
    test('asks the workspace for the file, with a line when given', () => {
        requestWorkspaceFile('src/app.ts')
        expect(peekWorkspaceTabRequest()).toBe('file')
        expect(peekWorkspaceFilePath()).toBe('src/app.ts')
        expect(peekWorkspaceFileLine()).toBe(null)
        requestWorkspaceFile('src/app.ts', 12)
        expect(peekWorkspaceFileLine()).toBe(12)
    })
})

describe('editor file helpers', () => {
    test('⌘P search: letters in order, file name first', () => {
        expect(scoreFilePath('src/app.ts', 'xyz')).toBe(null)
        expect(scoreFilePath('src/app.ts', 'app')).not.toBe(null)
        const results = quickOpenResults({
            files: ['src/app.ts', 'apps/web/package.json', 'src/lib/apple.ts'],
            recent: [],
            changed: [],
            query: 'app',
        })
        expect(results[0]).toBe('src/app.ts')
        expect(results).toHaveLength(3)
    })

    test('⌘P with nothing typed lists recent, then changed, then the other files', () => {
        expect(
            quickOpenResults({
                files: ['a.ts', 'b.ts', 'c.ts'],
                recent: ['b.ts'],
                changed: ['c.ts', 'b.ts'],
                query: '',
            })
        ).toEqual(['b.ts', 'c.ts', 'a.ts'])
    })

    test('the Files list: folders first, by name', () => {
        const tree = buildEditorTree(['src/b.ts', 'README.md', 'src/a/x.ts', 'src/a.ts'])
        expect(tree.map((n) => n.name)).toEqual(['src', 'README.md'])
        expect(tree[0].children.map((n) => n.name)).toEqual(['a', 'a.ts', 'b.ts'])
        expect(parentFolders('src/a/x.ts')).toEqual(['src', 'src/a'])
        expect(lineReference('src/a.ts', 7, 8)).toBe('src/a.ts:7-8')
        expect(lineReference('src/a.ts', 7, 7)).toBe('src/a.ts:7')
    })
})

describe('Editor tab', () => {
    test('no file open: a drawing and Open a file, which opens ⌘P', async () => {
        renderEditor()
        expect(screen.getByText('No file open')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Open a file' }))
        expect(screen.getByRole('dialog', { name: 'Go to file' })).toBeTruthy()
    })

    test('no computer: says so', () => {
        renderEditor({ machineStatus: 'none' })
        expect(screen.getByText('No computer yet')).toBeTruthy()
    })

    test('a requested file opens as a kept tab, its path on the tab (S1-B)', async () => {
        renderEditor({ request: { path: '/src/app.ts', id: 1 } })
        await openedText(/const a = 1/)
        const tab = screen.getByRole('tab', { name: /app\.ts/ })
        expect(tab.getAttribute('aria-selected')).toBe('true')
        expect(tab.getAttribute('data-preview')).toBe(null)
        expect(tab.getAttribute('title')).toBe('src/app.ts')
        expect(screen.queryByRole('navigation', { name: 'Path' })).toBeNull()
    })

    /** a file is for reading until "Edit file" (T-A) */
    const edit = () => {
        fireEvent.click(screen.getByRole('button', { name: /^More for / }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Edit file' }))
    }

    test('typing shows the unsaved dot; ⌘S saves to the sandbox and clears it', async () => {
        renderEditor({ request: { path: 'src/app.ts', id: 1 } })
        await openedText(/const a = 1/)
        edit()
        const view = editorView()
        act(() => {
            view.dispatch({ changes: { from: 0, insert: '// top\n' } })
        })
        expect(screen.getByTestId('editor-unsaved')).toBeTruthy()
        await act(async () => {
            fireEvent.keyDown(view.contentDOM, saveKey)
        })
        await waitFor(() => expect(saves).toHaveLength(1))
        expect(saves[0]).toEqual({
            sessionId: 'session-1',
            path: 'src/app.ts',
            content: '// top\nconst a = 1\nconst b = 2\nexport { a, b }',
        })
        await waitFor(() => expect(screen.queryByTestId('editor-unsaved')).toBeNull())
    })

    test('a refused save shows its message', async () => {
        saveError = new Error('This file is too big to save here.')
        renderEditor({ request: { path: 'src/app.ts', id: 1 } })
        await openedText(/const a = 1/)
        edit()
        const view = editorView()
        act(() => {
            view.dispatch({ changes: { from: 0, insert: 'x' } })
        })
        await act(async () => {
            fireEvent.keyDown(view.contentDOM, saveKey)
        })
        expect((await screen.findByRole('alert')).textContent).toContain(
            'This file is too big to save here.'
        )
        expect(screen.getByTestId('editor-unsaved')).toBeTruthy()
    })

    test('paused: the drawing with Resume covers a read only file (P1-A)', async () => {
        let resumed = 0
        renderEditor({
            request: { path: 'src/app.ts', id: 1 },
            machineStatus: 'paused',
            onResume: () => {
                resumed += 1
            },
        })
        await openedText(/const a = 1/)
        expect(screen.getByText('The computer is paused')).toBeTruthy()
        expect(editorView().state.readOnly).toBe(true)
        fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
        expect(resumed).toBe(1)
    })

    test('⌘P lists the files and opens one', async () => {
        renderEditor({ request: { path: 'src/app.ts', id: 1 } })
        await openedText(/const a = 1/)
        fireEvent.keyDown(window, { key: 'p', metaKey: true })
        const input = screen.getByPlaceholderText('Go to file')
        fireEvent.change(input, { target: { value: 'util' } })
        await screen.findByText('util.ts')
        fireEvent.keyDown(input, { key: 'Enter' })
        await openedText(/export const util = true/)
    })

    test('opening another file keeps the unsaved one in its own tab', async () => {
        const { rerenderWith } = renderEditor({ request: { path: 'src/app.ts', id: 1 } })
        await openedText(/const a = 1/)
        act(() => {
            editorView().dispatch({ changes: { from: 0, insert: 'x' } })
        })
        rerenderWith({ request: { path: 'src/lib/util.ts', id: 2 } })
        await openedText(/export const util = true/)
        expect(screen.queryByText('app.ts has unsaved changes')).toBeNull()
        // the unsaved tab keeps its text
        fireEvent.click(screen.getByRole('tab', { name: /app\.ts/ }))
        await openedText(/^xconst a = 1/)
        expect(saves).toHaveLength(0)
    })

    test('on a phone: one file, and opening another with unsaved text asks first', async () => {
        const pageMatchMedia = window.matchMedia
        window.matchMedia = ((query: string) => ({
            matches: query.includes('max-width'),
            media: query,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
        })) as never
        try {
            const { rerenderWith } = renderEditor({ request: { path: 'src/app.ts', id: 1 } })
            await openedText(/const a = 1/)
            // no tabs, the Files button of before
            expect(screen.queryByRole('tablist', { name: 'Open files' })).toBeNull()
            expect(screen.getByRole('button', { name: 'Show files' })).toBeTruthy()
            act(() => {
                editorView().dispatch({ changes: { from: 0, insert: 'x' } })
            })
            rerenderWith({ request: { path: 'src/lib/util.ts', id: 2 } })
            expect(screen.getByText('app.ts has unsaved changes')).toBeTruthy()
            fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
            await openedText(/export const util = true/)
            expect(saves).toHaveLength(0)
        } finally {
            window.matchMedia = pageMatchMedia
        }
    })

    test('December edits the open file: it reloads, or asks when there is unsaved text', async () => {
        useAppStore.setState({
            gitDiff:
                'diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,1 +1,1 @@\n-const a = 0\n+const a = 1\n',
        })
        renderEditor({ request: { path: 'src/app.ts', id: 1 } })
        await openedText(/const a = 1/)

        files['src/app.ts'] = 'const a = 2'
        act(() => {
            useAppStore.setState({
                gitDiff:
                    'diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,1 +1,1 @@\n-const a = 0\n+const a = 2\n',
            })
        })
        await openedText(/^const a = 2$/)

        act(() => {
            editorView().dispatch({ changes: { from: 0, insert: '// mine\n' } })
        })
        files['src/app.ts'] = 'const a = 3'
        act(() => {
            useAppStore.setState({
                gitDiff:
                    'diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,1 +1,1 @@\n-const a = 0\n+const a = 3\n',
            })
        })
        expect(await screen.findByText('December changed this file')).toBeTruthy()
        expect(editorView().state.doc.toString()).toBe('// mine\nconst a = 2')
        fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
        await openedText(/^const a = 3$/)
    })

    test('picked lines: Ask December opens a box that sends, Explain sends at once (A-A)', async () => {
        const sent: string[] = []
        const stop = onPromptSendRequest('session-1', (text) => sent.push(text))
        renderEditor({ request: { path: 'src/app.ts', id: 1 } })
        await openedText(/const a = 1/)
        const view = editorView()
        // happy-dom has no layout: the place of the buttons is made up
        view.coordsAtPos = () => ({ top: 10, bottom: 20, left: 30, right: 40 })
        const pick = () => {
            act(() => {
                view.dispatch({ selection: { anchor: 0, head: view.state.doc.line(2).to } })
            })
            fireEvent.mouseUp(screen.getByTestId('editor-host'))
        }
        pick()
        fireEvent.click(await screen.findByRole('button', { name: 'Explain' }))
        expect(sent).toEqual(['Explain src/app.ts:1-2'])
        expect(screen.queryByTestId('editor-ask-lines')).toBeNull()

        pick()
        fireEvent.click(await screen.findByRole('button', { name: 'Ask December' }))
        const box = await screen.findByPlaceholderText('Ask about lines 1-2')
        fireEvent.change(box, { target: { value: 'use let' } })
        fireEvent.keyDown(box, { key: 'Enter' })
        expect(sent[1]).toBe('src/app.ts:1-2 use let')
        await waitFor(() => expect(screen.queryByTestId('comment-box')).toBeNull())
        stop()

        // no chat took it: the text stays, with the reason
        pick()
        fireEvent.click(await screen.findByRole('button', { name: 'Ask December' }))
        const again = await screen.findByPlaceholderText('Ask about lines 1-2')
        fireEvent.change(again, { target: { value: 'use let' } })
        fireEvent.keyDown(again, { key: 'Enter' })
        expect(screen.getByText('Could not send. Open the chat and try again.')).toBeTruthy()
    })
})
