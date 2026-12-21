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
const { clearWorkspaceTabRequest, peekWorkspaceFileLine, peekWorkspaceFilePath } =
    await import('../src/features/preview/lib/workspaceTabRequest')

/** X1-A: files start closed; these tests read the diffs, so they open them as a user would */
const renderOpen = () => {
    const result = render(<ChangesWorkspace />)
    const button = screen.queryByRole('button', { name: 'Expand all' })
    if (button) fireEvent.click(button)
    return result
}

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
            oldStart: 40,
            newStart: 40,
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
        renderOpen()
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
        renderOpen()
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
        renderOpen()
        expect(await screen.findByText('Could not read the changes')).not.toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
        await waitFor(() => expect(calls).toBe(2))
        expect(await screen.findByTestId('changes-totals')).not.toBeNull()
    })

    test('a lockfile and a big file start closed, with no Load diff row; small files open', () => {
        useAppStore.setState({ gitDiff: `${LOCK}${BIG}${NEW_FILE}` })
        renderOpen()
        const lock = screen.getByTestId('diff-file-bun.lock')
        expect(lock.getAttribute('data-expanded')).toBe('false')
        // no tags after names (FH1) and no "Load diff" row under a closed file
        expect(within(lock).queryByText('Lockfile')).toBeNull()
        expect(within(lock).queryByText(/changed lines/)).toBeNull()
        expect(within(lock).queryByRole('button', { name: 'Load diff' })).toBeNull()
        expect(screen.getByTestId('diff-file-src/big.ts').getAttribute('data-expanded')).toBe(
            'false'
        )
        expect(
            screen
                .getByTestId('diff-file-apps/server/src/lib/rate-limit.ts')
                .getAttribute('data-expanded')
        ).toBe('true')
        // the header opens it, like any file
        fireEvent.click(within(lock).getByRole('button', { name: /^bun\.lock/ }))
        expect(lock.getAttribute('data-expanded')).toBe('true')
    })

    test('Collapse all while any file is open; Expand all leaves big files closed (CL1, CL2)', () => {
        useAppStore.setState({ gitDiff: `${LOCK}${BIG}${NEW_FILE}` })
        renderOpen()
        const lock = screen.getByTestId('diff-file-bun.lock')
        const small = screen.getByTestId('diff-file-apps/server/src/lib/rate-limit.ts')
        // the lockfile and the big file are closed, one small file is open: Collapse all
        fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
        expect(small.getAttribute('data-expanded')).toBe('false')
        fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
        expect(small.getAttribute('data-expanded')).toBe('true')
        expect(lock.getAttribute('data-expanded')).toBe('false')
        expect(screen.getByTestId('diff-file-src/big.ts').getAttribute('data-expanded')).toBe(
            'false'
        )
        expect(screen.getByRole('button', { name: 'Collapse all' })).not.toBeNull()
    })

    test('Expand all opens a lone big file, since there is nothing else to open', () => {
        useAppStore.setState({ gitDiff: LOCK })
        render(<ChangesWorkspace />)
        fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
        expect(screen.getByTestId('diff-file-bun.lock').getAttribute('data-expanded')).toBe('true')
    })

    test('unified only: no Unified / Split switch (DB1)', () => {
        useAppStore.setState({ gitDiff: NEW_FILE })
        renderOpen()
        expect(screen.queryByRole('radiogroup', { name: 'Diff view' })).toBeNull()
        expect(screen.queryByRole('radio', { name: 'Split' })).toBeNull()
    })

    test('no tags (FH1); a binary or renamed file says so in its body, no git header lines', () => {
        useAppStore.setState({ gitDiff: `${NEW_FILE}${BINARY}${RENAME}` })
        renderOpen()
        expect(
            within(screen.getByTestId('diff-file-apps/server/src/lib/rate-limit.ts')).queryByText(
                'New'
            )
        ).toBeNull()
        const logo = screen.getByTestId('diff-file-public/logo.png')
        expect(within(logo).queryByText('Binary')).toBeNull()
        expect(within(logo).getByText('Binary file, not shown.')).not.toBeNull()
        expect(logo.textContent).not.toContain('diff --git')
        const renamed = screen.getByTestId('diff-file-apps/server/src/lib/session-store.ts')
        expect(within(renamed).queryByText('Renamed')).toBeNull()
        expect(renamed.textContent).toContain('Renamed from apps/server/src/lib/store.ts')
        // no "+38 Added" words: counts are numbers
        expect(document.body.textContent).not.toContain('Added')
    })

    test('old and new line numbers in two columns', () => {
        useAppStore.setState({ gitDiff: EDIT })
        renderOpen()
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

    test('Open in Editor asks the Editor tab for that file at its first changed line', () => {
        useAppStore.setState({ gitDiff: NEW_FILE })
        renderOpen()
        // Open in Editor is a row of the file's ⋯ menu (OP-A)
        fireEvent.click(screen.getByRole('button', { name: 'More for rate-limit.ts' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Open in Editor' }))
        expect(peekWorkspaceFilePath()).toBe('apps/server/src/lib/rate-limit.ts')
        expect(peekWorkspaceFileLine()).toBe(1)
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

    test('on a phone the directory shows under the name', () => {
        setPhone(true)
        useAppStore.setState({ gitDiff: NEW_FILE })
        renderOpen()
        expect(screen.queryByTestId('tree-file-apps/server/src/lib/rate-limit.ts')).toBeNull()
        expect(screen.queryByRole('button', { name: 'Files' })).toBeNull()
        expect(screen.getByText('apps/server/src/lib')).not.toBeNull()
    })

    test('there is no file tree, side panel or Files button', () => {
        useAppStore.setState({ gitDiff: NEW_FILE })
        renderOpen()
        expect(screen.queryByTestId('tree-file-apps/server/src/lib/rate-limit.ts')).toBeNull()
        expect(screen.queryByRole('button', { name: 'Files' })).toBeNull()
    })
})
