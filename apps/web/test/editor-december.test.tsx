import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// the Editor made for December (review Sgjut5n9Wahw56Ve6r54ea): the changed files, why a
// line changed, edit, undo and put back, and following December while it works
const files: Record<string, string> = {}
const calls: string[] = []
// the file is written, but its answer is lost
let createFails = false

mock.module('../src/features/preview/api/sessionFiles', () => ({
    sessionFilesAPI: {
        getSessionFile: async (_sessionId: string, path: string) => {
            if (!(path in files)) throw new Error('This file is not there.')
            return { path, content: files[path] }
        },
        listSessionFiles: async () => ({ files: Object.keys(files).sort(), truncated: false }),
        saveSessionFile: async (_sessionId: string, path: string, content: string) => {
            calls.push(`save ${path}`)
            files[path] = content
            return { path, size: content.length }
        },
        createSessionFile: async (
            _sessionId: string,
            path: string,
            content: string,
            executable: boolean
        ) => {
            if (path in files) throw new Error('A file with this name is already there.')
            calls.push(`create ${path}${executable ? ' executable' : ''}`)
            files[path] = content
            if (createFails) throw new Error('The computer did not answer.')
            return { path, size: content.length }
        },
        deleteSessionFile: async (_sessionId: string, path: string) => {
            calls.push(`delete ${path}`)
            delete files[path]
            return { path }
        },
    },
}))

const { render, screen, cleanup, fireEvent, waitFor, act, within } =
    await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { EditorView } = await import('@codemirror/view')
const { useAppStore } = await import('../src/app/store')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { EditorWorkspace } = await import('../src/features/preview/components/EditorWorkspace')
const { clearWorkspaceTabRequest, peekWorkspaceChangesPath } =
    await import('../src/features/preview/lib/workspaceTabRequest')

const APP_BEFORE = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n'
const APP = 'one\n2\nthree\nfour\nfive\nsix\nseven\n8\n'
const NEW = 'export const made = true\n'
const APP_DIFF = `diff --git a/src/app.ts b/src/app.ts
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,8 +1,8 @@
 one
-two
+2
 three
 four
 five
 six
 seven
-eight
+8
`
const DIFF = `${APP_DIFF}diff --git a/src/new.ts b/src/new.ts
new file mode 100755
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1 @@
+${NEW}`

const edit = (id: string, path: string, oldText: string, newText: string, status = 'success') => ({
    type: 'command',
    toolCallId: id,
    toolName: 'edit_file',
    toolInput: { path, oldText, newText },
    status,
    output: 'ok',
})
const user = (id: string, content: string) => ({ id, role: 'user', content, status: 'done' })
const reply = (id: string, blocks: unknown[]) => ({
    id,
    role: 'assistant',
    content: '',
    status: 'done',
    blocks,
})
const MESSAGES = [
    user('u1', 'Use digits'),
    reply('a1', [edit('t1', 'src/app.ts', 'two', '2')]),
    user('u2', 'Also the last line'),
    reply('a2', [edit('t2', 'src/app.ts', 'eight', '8')]),
]

beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    clearWorkspaceTabRequest()
    for (const key of Object.keys(files)) delete files[key]
    files['src/app.ts'] = APP
    files['src/new.ts'] = NEW
    files['src/other.ts'] = 'other\n'
    calls.length = 0
    createFails = false
    let readAt = 1
    ;(sessionAPI as { getSessionDiff: unknown }).getSessionDiff = async () => ({
        gitStatus: '',
        gitDiff: DIFF,
        updatedAt: (readAt += 1),
    })
    useAppStore.setState({
        gitDiff: DIFF,
        messages: MESSAGES,
        isGenerating: false,
        pullRequest: null,
    } as never)
})
afterEach(cleanup)

type Props = React.ComponentProps<typeof EditorWorkspace>
const renderEditor = (props: Partial<Props> = {}) =>
    render(
        <QueryClientProvider
            client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
            <EditorWorkspace sessionId="s1" isVisible machineStatus="ready" {...props} />
        </QueryClientProvider>
    )
const view = () => {
    const dom = screen.getByTestId('editor-host').querySelector('.cm-editor') as HTMLElement
    return EditorView.findFromDOM(dom)!
}
const shows = (text: string) => waitFor(() => expect(view().state.doc.toString()).toBe(text))
const openApp = async () => {
    renderEditor({ request: { path: 'src/app.ts', id: 1 } })
    await shows(APP)
}
const line = () => screen.getByTestId('editor-change-line').textContent
const card = () => within(screen.getByTestId('editor-change-card'))
const menuItem = (name: string) => {
    fireEvent.click(screen.getByRole('button', { name: /^More for / }))
    return screen.getByRole('menuitem', { name })
}
const changedFiles = () =>
    within(screen.getByRole('list', { name: 'Changed files' }))
        .getAllByRole('button')
        .map((button) => button.getAttribute('title'))

describe('the changed files (L-A)', () => {
    test('it opens on them, at the first one; All is the whole tree', async () => {
        renderEditor()
        await shows(APP)
        expect(changedFiles()).toEqual(['src/app.ts', 'src/new.ts'])
        fireEvent.click(screen.getByRole('button', { name: 'All' }))
        await waitFor(() =>
            expect(screen.getByRole('tree', { name: 'Files' }).textContent).toContain('other.ts')
        )
    })

    test('a deleted file has no text to open: Changes shows it', async () => {
        useAppStore.setState({
            gitDiff:
                'diff --git a/gone.ts b/gone.ts\ndeleted file mode 100644\n--- a/gone.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n',
        })
        renderEditor()
        fireEvent.click(await screen.findByTitle('gone.ts'))
        expect(peekWorkspaceChangesPath()).toBe('gone.ts')
    })
})

describe('why a line changed (W-A)', () => {
    test('the arrows go through the changes, each with its message and the old lines', async () => {
        await openApp()
        expect(line()).toContain('Changed by December')
        fireEvent.click(screen.getByRole('button', { name: 'Next change' }))
        expect(card().getByText('Use digits')).toBeTruthy()
        expect(card().getByText('- two')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Next change' }))
        expect(card().getByText('Also the last line')).toBeTruthy()
        expect(line()).toContain('2 of 2')
        fireEvent.click(card().getByRole('button', { name: 'Close' }))
        expect(screen.queryByTestId('editor-change-card')).toBeNull()
    })

    test('a change no edit step has shows no message', async () => {
        useAppStore.setState({ messages: [] } as never)
        await openApp()
        fireEvent.click(screen.getByRole('button', { name: 'Next change' }))
        expect(card().getByText('Changed in this session')).toBeTruthy()
        expect(card().queryByText('View in chat')).toBeNull()
        expect(line()).not.toContain('December')
    })
})

describe('reading first (T-A)', () => {
    test('a file is read only until Edit file; a save ends the edit', async () => {
        await openApp()
        expect(view().state.readOnly).toBe(true)
        fireEvent.click(menuItem('Edit file'))
        expect(view().state.readOnly).toBe(false)
        expect(screen.getByText('Editing app.ts')).toBeTruthy()
        act(() => view().dispatch({ changes: { from: 0, insert: 'zero\n' } }))
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        await waitFor(() => expect(view().state.readOnly).toBe(true))
        expect(files['src/app.ts']).toBe(`zero\n${APP}`)
        expect(screen.queryByText('Editing app.ts')).toBeNull()
    })

    test('Cancel asks before text is lost, then the saved text is back', async () => {
        await openApp()
        fireEvent.click(menuItem('Edit file'))
        act(() => view().dispatch({ changes: { from: 0, insert: 'zero\n' } }))
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
        expect(view().state.readOnly).toBe(false)
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
        await shows(APP)
        expect(view().state.readOnly).toBe(true)
        expect(calls).toEqual([])
    })
})

describe('undo (U-A)', () => {
    test('one change from its card, and Put back', async () => {
        await openApp()
        fireEvent.click(screen.getByRole('button', { name: 'Next change' }))
        fireEvent.click(card().getByRole('button', { name: 'Undo' }))
        await waitFor(() => expect(files['src/app.ts']).toBe(APP.replace('2', 'two')))
        await shows(APP.replace('2', 'two'))
        fireEvent.click(await screen.findByRole('button', { name: 'Put back' }))
        await waitFor(() => expect(files['src/app.ts']).toBe(APP))
    })

    test('the whole file asks first', async () => {
        await openApp()
        fireEvent.click(menuItem('Undo changes'))
        expect(screen.getByText("Undo December's changes in app.ts?")).toBeTruthy()
        expect(calls).toEqual([])
        fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
        await shows(APP_BEFORE)
        await waitFor(() => expect(changedFiles()).toEqual(['src/new.ts']))
    })

    test('a new file goes, and Put back makes it again', async () => {
        renderEditor({ request: { path: 'src/new.ts', id: 1 } })
        await shows(NEW)
        fireEvent.click(menuItem('Undo changes'))
        expect(screen.getByText(/This deletes the file/)).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
        await waitFor(() => expect(calls).toEqual(['delete src/new.ts']))
        fireEvent.click(await screen.findByRole('button', { name: 'Put back' }))
        await waitFor(() => expect(files['src/new.ts']).toBe(NEW))
        expect(calls).toEqual(['delete src/new.ts', 'create src/new.ts executable'])
    })

    test('Put back with a lost answer: the file is there with its text, so it worked', async () => {
        createFails = true
        renderEditor({ request: { path: 'src/new.ts', id: 1 } })
        await shows(NEW)
        fireEvent.click(menuItem('Undo changes'))
        fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
        fireEvent.click(await screen.findByRole('button', { name: 'Put back' }))
        await waitFor(() => expect(files['src/new.ts']).toBe(NEW))
        await waitFor(() => expect(screen.queryByText('Put back')).toBeNull())
        expect(screen.queryByRole('alert')).toBeNull()
    })

    test('a file undone from the list can be put back while another file shows', async () => {
        renderEditor({ request: { path: 'src/other.ts', id: 1 } })
        await shows('other\n')
        fireEvent.contextMenu(await screen.findByTitle('src/app.ts'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Undo changes' }))
        fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
        await waitFor(() => expect(files['src/app.ts']).toBe(APP_BEFORE))
        fireEvent.click(await screen.findByRole('button', { name: 'Put back' }))
        await waitFor(() => expect(files['src/app.ts']).toBe(APP))
    })

    test('a file that changed since the diff is not written', async () => {
        await openApp()
        files['src/app.ts'] = APP.replace('2', 'II')
        fireEvent.click(menuItem('Undo changes'))
        fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
        expect((await screen.findByRole('alert')).textContent).toContain('app.ts changed since')
        expect(calls).toEqual([])
    })

    test('a file that changed after the undo is not put back', async () => {
        await openApp()
        fireEvent.click(menuItem('Undo changes'))
        fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
        const putBack = await screen.findByRole('button', { name: 'Put back' })
        files['src/app.ts'] = 'new work\n'
        fireEvent.click(putBack)
        expect((await screen.findByRole('alert')).textContent).toContain('stays as it is')
        expect(files['src/app.ts']).toBe('new work\n')
    })
})

describe('the menu (M-A, M-C)', () => {
    test('a file with no changes has no Show changes and no Undo', async () => {
        renderEditor({ request: { path: 'src/other.ts', id: 1 } })
        await shows('other\n')
        fireEvent.click(screen.getByRole('button', { name: 'More for other.ts' }))
        const rows = within(screen.getByRole('menu')).queryAllByText(/.+/, {
            selector: 'button > span',
        })
        expect(rows.map((row) => row.textContent)).toEqual([
            'Ask about this file',
            'Edit file',
            'Wrap long lines',
            'Copy path',
        ])
        expect(screen.queryByTestId('editor-change-line')).toBeNull()
    })
})

describe('following December (F-A)', () => {
    const work = (blocks: unknown[]) =>
        act(() =>
            useAppStore.setState({
                isGenerating: true,
                messages: [...MESSAGES, user('u3', 'Go on'), reply('a3', blocks)],
            } as never)
        )

    test('it opens the file December writes; a click stops it, Follow starts it again', async () => {
        await openApp()
        await screen.findByRole('list', { name: 'Changed files' })
        work([edit('t3', 'src/other.ts', 'other', 'others', 'running')])
        await shows('other\n')
        expect(line()).toBe('December is working in this fileFollowing')

        fireEvent.pointerDown(screen.getByTestId('editor-host'))
        work([
            edit('t3', 'src/other.ts', 'other', 'others'),
            edit('t4', 'src/new.ts', 'made', 'done', 'running'),
        ])
        expect(line()).toBe('December is working in new.tsFollow')
        await shows('other\n')
        fireEvent.click(screen.getByRole('button', { name: 'Follow' }))
        await shows(NEW)
    })

    test('a file the user picks with the keyboard is not replaced', async () => {
        await openApp()
        await screen.findByRole('list', { name: 'Changed files' })
        work([edit('t3', 'src/new.ts', 'made', 'done', 'running')])
        await shows(NEW)
        fireEvent.keyDown(window, { key: 'p', metaKey: true })
        const box = screen.getByPlaceholderText('Go to file')
        fireEvent.change(box, { target: { value: 'other' } })
        await screen.findByText('other.ts')
        fireEvent.keyDown(box, { key: 'Enter' })
        await shows('other\n')
        expect(line()).toBe('December is working in new.tsFollow')
    })

    test('the text December wrote shows, not the one read before', async () => {
        renderEditor({ request: { path: 'src/other.ts', id: 1 } })
        await shows('other\n')
        fireEvent.click(await screen.findByTitle('src/app.ts'))
        await shows(APP)
        files['src/other.ts'] = 'others\n'
        work([edit('t3', 'src/other.ts', 'other', 'others')])
        await shows('others\n')
    })

    test('a file left in edit mode with no tab does not hold the follow', async () => {
        renderEditor()
        await shows(APP)
        fireEvent.click(menuItem('Edit file'))
        fireEvent.click(screen.getByRole('button', { name: 'Close app.ts' }))
        fireEvent.click(await screen.findByTitle('src/new.ts'))
        await shows(NEW)
        work([edit('t3', 'src/other.ts', 'other', 'others', 'running')])
        await shows('other\n')
    })

    test('a file that is edited by hand stays, and undo waits for the end of the run', async () => {
        await openApp()
        fireEvent.click(menuItem('Edit file'))
        work([edit('t3', 'src/other.ts', 'other', 'others', 'running')])
        expect(view().state.doc.toString()).toBe(APP)
        expect(screen.getByText('Editing app.ts')).toBeTruthy()
        expect(menuItem('Undo changes').hasAttribute('disabled')).toBe(true)
    })
})
