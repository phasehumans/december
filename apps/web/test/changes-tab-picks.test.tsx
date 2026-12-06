import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, cleanup, fireEvent, act, waitFor, within } =
    await import('@testing-library/react')
const { useAppStore } = await import('../src/app/store')
const { ChangesWorkspace } = await import('../src/features/preview/components/ChangesWorkspace')
const { bulkyKindOf, parseUnifiedGitDiff } =
    await import('../src/features/preview/utils/diffParser')
const { sessionAPI } = await import('../src/features/sessions/api/session')
const { clearWorkspaceTabRequest, peekWorkspaceFilePath } =
    await import('../src/features/preview/lib/workspaceTabRequest')

const BINARY = `diff --git a/public/logo.png b/public/logo.png
index 3f2a91c..9c1d0e4 100644
Binary files a/public/logo.png and b/public/logo.png differ
`
const RENAME = `diff --git a/apps/server/src/lib/store.ts b/apps/server/src/lib/session-store.ts
similarity index 100%
rename from apps/server/src/lib/store.ts
rename to apps/server/src/lib/session-store.ts
`
const EDIT = `diff --git a/apps/server/src/lib/auth.ts b/apps/server/src/lib/auth.ts
index 1..2 100644
--- a/apps/server/src/lib/auth.ts
+++ b/apps/server/src/lib/auth.ts
@@ -40,3 +40,3 @@ export const login
 const a = 1
-const user = find()
+const limited = check()
 return a
\\ No newline at end of file
`
const NEW_FILE = `diff --git a/apps/server/src/lib/rate-limit.ts b/apps/server/src/lib/rate-limit.ts
new file mode 100644
--- /dev/null
+++ b/apps/server/src/lib/rate-limit.ts
@@ -0,0 +1,2 @@
+export const limit = 5
+export const windowMs = 60_000
`
const lockLines = Array.from({ length: 20 }, (_, i) => `+  "pkg-${i}": ["pkg-${i}@1.0.0"],`)
const LOCK = `diff --git a/bun.lock b/bun.lock
index 1..2 100644
--- a/bun.lock
+++ b/bun.lock
@@ -1,1 +1,21 @@
 {
${lockLines.join('\n')}
`
const bigLines = Array.from({ length: 320 }, (_, i) => `+line ${i}`)
const BIG = `diff --git a/src/big.ts b/src/big.ts
new file mode 100644
--- /dev/null
+++ b/src/big.ts
@@ -0,0 +1,320 @@
${bigLines.join('\n')}
`

const realMatchMedia = window.matchMedia
const realRect = HTMLElement.prototype.getBoundingClientRect
const setPhone = (isPhone: boolean) => {
    window.matchMedia = ((query: string) => ({
        matches: isPhone,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia
}

beforeEach(() => {
    useAppStore.setState({
        messages: [],
        gitDiff: null,
        gitStatus: null,
        activeProjectId: null,
        isGenerating: false,
    })
    clearWorkspaceTabRequest()
    setPhone(false)
})

afterEach(() => {
    cleanup()
    clearWorkspaceTabRequest()
    window.matchMedia = realMatchMedia
    HTMLElement.prototype.getBoundingClientRect = realRect
})

describe('the diff parser', () => {
    test('a binary file has no lines, only its mark', () => {
        const [file] = parseUnifiedGitDiff(BINARY)
        expect(file!.binary).toBe(true)
        expect(file!.lines).toEqual([])
        expect(file!.diff).toBe('')
    })

    test('a rename with no edits has no lines and names its old path', () => {
        const [file] = parseUnifiedGitDiff(RENAME)
        expect(file!.filePath).toBe('apps/server/src/lib/session-store.ts')
        expect(file!.renamedFrom).toBe('apps/server/src/lib/store.ts')
        expect(file!.lines).toEqual([])
    })

    test('no empty last line; "No newline" is a note; the hunk keeps its function', () => {
        const [file] = parseUnifiedGitDiff(EDIT)
        const lines = file!.lines
        expect(lines[0]).toEqual({
            type: 'hunk',
            content: '@@ -40,3 +40,3 @@',
            section: 'export const login',
        })
        expect(lines[lines.length - 1]).toEqual({
            type: 'note',
            content: 'No newline at end of file',
        })
        expect(lines.filter((line) => line.type === 'context')).toHaveLength(2)
    })

    test('lockfiles and built files are bulky; written files are not', () => {
        expect(bulkyKindOf('bun.lock')).toBe('Lockfile')
        expect(bulkyKindOf('apps/web/package-lock.json')).toBe('Lockfile')
        expect(bulkyKindOf('apps/web/dist/index.js')).toBe('Generated')
        expect(bulkyKindOf('public/app.min.js')).toBe('Generated')
        expect(bulkyKindOf('src/auth.ts')).toBeNull()
        expect(bulkyKindOf('src/build-steps.ts')).toBeNull()
    })
})

describe('the Changes tab', () => {
    test('no edits yet: the drawing and "No changes yet"', () => {
        render(<ChangesWorkspace />)
        expect(screen.getByTestId('workspace-empty-state')).not.toBeNull()
        expect(screen.getByText('No changes yet')).not.toBeNull()
        expect(screen.queryByText('Nothing to compare')).toBeNull()
    })

    test('grey rows while the diff is read, then the files', async () => {
        let answer: (value: { gitDiff: string; gitStatus: string }) => void = () => {}
        sessionAPI.getSessionDiff = mock(
            () => new Promise<{ gitDiff: string; gitStatus: string }>((r) => (answer = r))
        )
        useAppStore.setState({ activeProjectId: 'sess-1' })
        render(<ChangesWorkspace />)
        expect(screen.getByTestId('changes-skeleton')).not.toBeNull()
        await act(async () => answer({ gitDiff: NEW_FILE, gitStatus: '' }))
        expect(
            await screen.findByTestId('diff-file-apps/server/src/lib/rate-limit.ts')
        ).not.toBeNull()
    })

    test('a failed read says so, and Try again reads again', async () => {
        let calls = 0
        sessionAPI.getSessionDiff = mock(async () => {
            calls++
            if (calls === 1) throw new Error('network')
            return { gitDiff: NEW_FILE, gitStatus: '' }
        })
        useAppStore.setState({ activeProjectId: 'sess-2' })
        render(<ChangesWorkspace />)
        expect(await screen.findByText('Could not read the changes')).not.toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        await waitFor(() => expect(calls).toBe(2))
        expect(await screen.findByTestId('changes-totals')).not.toBeNull()
    })

    test('a lockfile and a big file start closed with Load diff; small files open', () => {
        useAppStore.setState({ gitDiff: `${LOCK}${BIG}${NEW_FILE}` })
        render(<ChangesWorkspace />)
        const lock = screen.getByTestId('diff-file-bun.lock')
        expect(lock.getAttribute('data-expanded')).toBe('false')
        expect(within(lock).getByText('Lockfile')).not.toBeNull()
        expect(screen.getByTestId('diff-file-src/big.ts').getAttribute('data-expanded')).toBe(
            'false'
        )
        expect(
            screen
                .getByTestId('diff-file-apps/server/src/lib/rate-limit.ts')
                .getAttribute('data-expanded')
        ).toBe('true')
        fireEvent.click(within(lock).getByRole('button', { name: 'Load diff' }))
        expect(lock.getAttribute('data-expanded')).toBe('true')
    })

    test('tags: New, Binary, Renamed; a binary row says so, no git header lines', () => {
        useAppStore.setState({ gitDiff: `${NEW_FILE}${BINARY}${RENAME}` })
        render(<ChangesWorkspace />)
        expect(
            within(screen.getByTestId('diff-file-apps/server/src/lib/rate-limit.ts')).getByText(
                'New'
            )
        ).not.toBeNull()
        const logo = screen.getByTestId('diff-file-public/logo.png')
        expect(within(logo).getByText('Binary')).not.toBeNull()
        expect(within(logo).getByText('Binary file, not shown.')).not.toBeNull()
        expect(logo.textContent).not.toContain('diff --git')
        const renamed = screen.getByTestId('diff-file-apps/server/src/lib/session-store.ts')
        expect(within(renamed).getByText('Renamed')).not.toBeNull()
        expect(renamed.textContent).toContain('Renamed from apps/server/src/lib/store.ts')
        // no "+38 Added" words: counts are numbers
        expect(document.body.textContent).not.toContain('Added')
    })

    test('old and new line numbers in two columns', () => {
        useAppStore.setState({ gitDiff: EDIT })
        render(<ChangesWorkspace />)
        const rows = Array.from(
            screen
                .getByTestId('diff-file-apps/server/src/lib/auth.ts')
                .querySelectorAll('.items-stretch')
        )
        const numbers = rows.map((row) =>
            Array.from(row.children)
                .slice(1, 3)
                .map((cell) => cell.textContent)
        )
        // context, deleted (old number only), added (new number only), context
        expect(numbers).toEqual([
            ['40', '40'],
            ['41', ''],
            ['', '41'],
            ['42', '42'],
        ])
        expect(screen.getByTestId('diff-note').textContent).toBe('No newline at end of file')
    })

    test('the tree joins single folders and has no dots or icons', () => {
        useAppStore.setState({ gitDiff: `${NEW_FILE}${EDIT}` })
        render(<ChangesWorkspace />)
        expect(screen.getByRole('button', { name: 'apps/server/src/lib' })).not.toBeNull()
        expect(document.querySelector('.bg-amber-600\\/80')).toBeNull()
    })

    test('Open file asks the file tab for that file', () => {
        useAppStore.setState({ gitDiff: NEW_FILE })
        render(<ChangesWorkspace />)
        fireEvent.click(screen.getByRole('button', { name: 'Open file' }))
        expect(peekWorkspaceFilePath()).toBe('apps/server/src/lib/rate-limit.ts')
    })

    test('while December works, files the turn changed get a blue dot', () => {
        useAppStore.setState({
            gitDiff: `${NEW_FILE}${EDIT}`,
            isGenerating: true,
            messages: [
                { id: 'u1', role: 'user', content: 'add a limit' },
                {
                    id: 'a1',
                    role: 'assistant',
                    content: '',
                    blocks: [
                        {
                            type: 'file_change',
                            filePath: '/workspace/apps/server/src/lib/rate-limit.ts',
                            action: 'created',
                            diff: '+export const limit = 5',
                        },
                    ],
                },
            ],
        })
        const { rerender } = render(<ChangesWorkspace />)
        const header = screen.getByTestId('diff-file-apps/server/src/lib/rate-limit.ts')
        expect(within(header).getByTestId('new-edit-dot')).not.toBeNull()
        expect(
            within(screen.getByTestId('diff-file-apps/server/src/lib/auth.ts')).queryByTestId(
                'new-edit-dot'
            )
        ).toBeNull()
        act(() => useAppStore.setState({ isGenerating: false }))
        rerender(<ChangesWorkspace />)
        expect(screen.queryAllByTestId('new-edit-dot')).toHaveLength(0)
    })

    test('on a phone there is no tree; the directory shows under the name', () => {
        setPhone(true)
        useAppStore.setState({ gitDiff: NEW_FILE })
        render(<ChangesWorkspace />)
        expect(screen.queryByTestId('tree-file-apps/server/src/lib/rate-limit.ts')).toBeNull()
        expect(screen.queryByRole('button', { name: 'Files' })).toBeNull()
        expect(screen.getByText('apps/server/src/lib')).not.toBeNull()
    })

    test('a narrow tab hides the tree behind the Files button', () => {
        HTMLElement.prototype.getBoundingClientRect = function () {
            return { width: 600, height: 500, top: 0, left: 0, right: 600, bottom: 500 } as DOMRect
        }
        useAppStore.setState({ gitDiff: NEW_FILE })
        render(<ChangesWorkspace />)
        expect(screen.queryByTestId('tree-file-apps/server/src/lib/rate-limit.ts')).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Files' }))
        const list = screen.getByTestId('changes-files-list')
        fireEvent.click(within(list).getByTestId('tree-file-apps/server/src/lib/rate-limit.ts'))
        expect(screen.queryByTestId('changes-files-list')).toBeNull()
    })
})
