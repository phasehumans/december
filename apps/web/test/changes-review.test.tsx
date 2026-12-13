import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

// the Changes tab review (LA5EHhuK4r44iezhV4JbJT): comments, review, viewed, collapse,
// split rows, word marks, hidden lines and the Open in menu

const { render, screen, cleanup, fireEvent, act, within } = await import('@testing-library/react')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { useAppStore } = await import('../src/app/store')
const { ChangesWorkspace } = await import('../src/features/preview/components/ChangesWorkspace')
const { useChangesState, diffHash } = await import('../src/features/preview/lib/changesState')
const { parseUnifiedGitDiff } = await import('../src/features/preview/utils/diffParser')
const {
    changedWords,
    withWordMarks,
    toSplitRows,
    hiddenGaps,
    gapLines,
    gapHiddenCount,
    fileLinks,
} = await import('../src/features/preview/utils/diffView')
const { commentOfRange, anchorIndexOf } =
    await import('../src/features/preview/components/changes/FileDiff')
const { formatReviewPrompt, reviewOfBlocks, onReviewSendRequest, requestReviewSend } =
    await import('../src/features/chat/lib/review')
const { mapBackendMessageToUIMessage } = await import('../src/features/chat/utils')
const { ReviewCard } = await import('../src/features/chat/components/ReviewCard')
const { sessionFilesAPI } = await import('../src/features/preview/api/sessionFiles')

const SESSION = 'session-1'

const EDIT = `diff --git a/src/auth.ts b/src/auth.ts
index 1..2 100644
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -40,4 +40,4 @@ export const login
 const a = 1
-if (!row) throw new AppError('Not found', 404)
+if (!row) throw new AppError('Secret not found', 404)
 const b = 2
 return a
`
const SECOND = `diff --git a/src/page.tsx b/src/page.tsx
index 1..2 100644
--- a/src/page.tsx
+++ b/src/page.tsx
@@ -10,2 +10,3 @@
 <table>
+<tr />
 </table>
`
const SECOND_CHANGED = SECOND.replace('+<tr />', '+<tr className="row" />')

const realMatchMedia = window.matchMedia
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

const renderTab = (session?: Record<string, unknown>) => {
    const client = new QueryClient()
    if (session) client.setQueryData(['session', SESSION], session)
    return render(
        <QueryClientProvider client={client}>
            <ChangesWorkspace />
        </QueryClientProvider>
    )
}

const fileOf = (path: string) => screen.getByTestId(`diff-file-${path}`)
const lineRow = (index: number) => within(fileOf('src/auth.ts')).getByTestId(`diff-line-${index}`)

/** a pick on the line numbers: mouse down on the first, over the last, up */
const pickLines = (from: number, to = from) => {
    const start = lineRow(from).querySelectorAll('div')[2]!
    fireEvent.mouseDown(start, { button: 0 })
    if (to !== from) fireEvent.mouseEnter(lineRow(to))
    fireEvent.mouseUp(document)
}

beforeEach(() => {
    window.localStorage.clear()
    useChangesState.setState({ sessions: {} })
    useAppStore.setState({
        messages: [],
        gitDiff: `${EDIT}${SECOND}`,
        gitStatus: null,
        activeProjectId: SESSION,
        isGenerating: false,
        pullRequest: null,
    })
    setPhone(false)
})

afterEach(() => {
    cleanup()
    window.matchMedia = realMatchMedia
})

describe('diff parts', () => {
    test('word marks: only the changed words of a line pair', () => {
        const marks = changedWords(
            "throw new AppError('Not found', 404)",
            "throw new AppError('Secret not found', 404)"
        )
        expect(marks).not.toBeNull()
        const [before, after] = marks!
        // the shared " found" stays plain
        expect("throw new AppError('Not found', 404)".slice(before.start, before.end)).toBe('Not')
        expect("throw new AppError('Secret not found', 404)".slice(after.start, after.end)).toBe(
            'Secret not'
        )
        // lines with nothing in common stay plain
        expect(changedWords('abc', 'xyz')).toBeNull()
        const lines = withWordMarks(parseUnifiedGitDiff(EDIT)[0]!.lines)
        expect(lines.find((line) => line.type === 'deleted')!.highlightRanges).toHaveLength(1)
        expect(lines.find((line) => line.type === 'added')!.highlightRanges).toHaveLength(1)
    })

    test('split rows: context on both sides, a deleted line beside its added line', () => {
        const rows = toSplitRows(parseUnifiedGitDiff(EDIT)[0]!.lines)
        expect(rows[0]!.kind).toBe('full')
        const pair = rows[2]!
        expect(pair.kind).toBe('pair')
        if (pair.kind !== 'pair') return
        expect(pair.left!.line.type).toBe('deleted')
        expect(pair.right!.line.type).toBe('added')
    })

    test('hidden lines: above a hunk next to it, after the last hunk from its end', () => {
        const lines = parseUnifiedGitDiff(EDIT)[0]!.lines
        const gaps = hiddenGaps(lines)
        expect(gaps).toEqual([
            { hunkIndex: 0, fromNew: 1, toNew: 39, shift: 0 },
            { hunkIndex: -1, fromNew: 44, toNew: null, shift: 0 },
        ])
        const file = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`)
        const above = gapLines(gaps[0]!, file, 20)
        expect(above[0]!.newLine).toBe(20)
        expect(above[above.length - 1]!.newLine).toBe(39)
        expect(gapHiddenCount(gaps[0]!, file.length, 20)).toBe(19)
        const after = gapLines(gaps[1]!, file, 20)
        expect(after.map((line) => line.newLine)).toEqual([44, 45, 46, 47, 48, 49, 50])
        expect(gapHiddenCount(gaps[1]!, file.length, 20)).toBe(0)
        expect(gapHiddenCount(gaps[1]!, null, 0)).toBeNull()
    })

    test('file links: GitHub and VS Code for the Web, GitLab, none before a push', () => {
        expect(
            fileLinks({
                repoUrl: 'https://github.com/acme/app.git',
                branch: 'december/fix-auth',
                path: 'src/a b.ts',
                line: 47,
            })
        ).toEqual({
            host: 'github',
            hostUrl: 'https://github.com/acme/app/blob/december/fix-auth/src/a%20b.ts#L47',
            editorUrl: 'https://vscode.dev/github/acme/app/blob/december/fix-auth/src/a%20b.ts',
        })
        expect(
            fileLinks({ repoUrl: 'git@gitlab.com:acme/group/app.git', branch: 'b', path: 'x.ts' })
        ).toEqual({
            host: 'gitlab',
            hostUrl: 'https://gitlab.com/acme/group/app/-/blob/b/x.ts',
            editorUrl: null,
        })
        expect(
            fileLinks({ repoUrl: 'https://github.com/acme/app', branch: null, path: 'x' })
        ).toBeNull()
        expect(fileLinks({ repoUrl: 'javascript:alert(1)', branch: 'b', path: 'x' })).toBeNull()
        expect(
            fileLinks({ repoUrl: 'http://github.com/acme/app', branch: 'b', path: 'x' })
        ).toBeNull()
    })

    test('a comment range: new lines, or old lines when only deleted lines are picked', () => {
        const lines = parseUnifiedGitDiff(EDIT)[0]!.lines
        expect(commentOfRange(lines, 1, 3, 'src/auth.ts')).toMatchObject({
            startLine: 40,
            endLine: 41,
            side: 'new',
        })
        const deletedOnly = commentOfRange(lines, 2, 2, 'src/auth.ts')
        expect(deletedOnly).toMatchObject({ startLine: 41, side: 'old' })
        expect(deletedOnly!.endLine).toBeUndefined()
        expect(
            anchorIndexOf(lines, { path: 'src/auth.ts', startLine: 41, side: 'old', text: 'x' })
        ).toBe(2)
        expect(
            anchorIndexOf(lines, { path: 'src/auth.ts', startLine: 41, side: 'new', text: 'x' })
        ).toBe(3)
        expect(
            anchorIndexOf(lines, { path: 'src/auth.ts', startLine: 99, side: 'new', text: 'x' })
        ).toBe(-1)
    })

    test('a viewed mark follows the diff text', () => {
        expect(diffHash('a')).toBe(diffHash('a'))
        expect(diffHash('a')).not.toBe(diffHash('b'))
    })
})

describe('the review text and its card', () => {
    const review = {
        comments: [
            {
                path: 'src/auth.ts',
                startLine: 41,
                side: 'new' as const,
                quote: "if (!row) throw new AppError('Secret not found', 404)",
                text: 'Keep the 404',
            },
            { path: 'src/page.tsx', text: 'Split this file' },
        ],
        note: 'Run the tests',
    }

    test('the prompt names each place, quotes the code and ends with the note', () => {
        expect(formatReviewPrompt(review)).toBe(
            [
                'Review of your changes (2 comments)',
                "src/auth.ts:41\n> if (!row) throw new AppError('Secret not found', 404)\nKeep the 404",
                'src/page.tsx\nSplit this file',
                'Run the tests',
            ].join('\n\n')
        )
    })

    test('a saved user message with a review block shows the card, not steps', () => {
        const message = mapBackendMessageToUIMessage({
            id: 'm1',
            role: 'USER',
            content: formatReviewPrompt(review),
            blocks: [{ type: 'review', ...review }],
        } as never)
        expect(message.review).toEqual(review)
        expect(message.blocks).toBeUndefined()
        expect(reviewOfBlocks([{ type: 'review', comments: [{ path: 1 }] }])).toBeNull()
        expect(reviewOfBlocks('x')).toBeNull()
    })

    test('the card shows the note, the count, the places and the comments', () => {
        render(<ReviewCard review={review} />)
        expect(screen.getByText('Run the tests')).not.toBeNull()
        expect(screen.getByText('Review · 2 comments')).not.toBeNull()
        expect(screen.getByText('auth.ts:41')).not.toBeNull()
        expect(screen.getByText('Split this file')).not.toBeNull()
    })

    test('a review goes only to the chat of its session', () => {
        const got: unknown[] = []
        const stop = onReviewSendRequest('other', (sent) => got.push(sent))
        expect(requestReviewSend(SESSION, review)).toBe(false)
        stop()
        const stop2 = onReviewSendRequest(SESSION, (sent) => got.push(sent))
        expect(requestReviewSend(SESSION, review)).toBe(true)
        stop2()
        expect(got).toEqual([review])
    })
})

describe('comments in the Changes tab', () => {
    test('a picked line gets a box; Comment keeps a draft and shows Review with its count', () => {
        renderTab()
        pickLines(3)
        const box = screen.getByRole('textbox', { name: 'Comment' })
        expect(screen.getByText('Line 41')).not.toBeNull()
        fireEvent.change(box, { target: { value: 'Keep the 404' } })
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        expect(screen.getByTestId('review-draft').textContent).toContain('Keep the 404')
        // a quiet note (CC3): the text and its line, no Pending tag
        expect(screen.getByTestId('review-draft').textContent).toContain('Line 41')
        expect(screen.getByTestId('review-draft').textContent).not.toContain('Pending')
        expect(screen.getByRole('button', { name: /^Review/ }).textContent).toContain('1')
        // kept in this browser for the session (CM3-A)
        expect(window.localStorage.getItem(`december.changes.${SESSION}`)).toContain('Keep the 404')
    })

    test('a drag over the line numbers picks a range', () => {
        renderTab()
        pickLines(1, 4)
        expect(screen.getByText('Lines 40-42')).not.toBeNull()
    })

    test('Esc closes the box and keeps nothing', () => {
        renderTab()
        pickLines(1)
        fireEvent.keyDown(screen.getByRole('textbox', { name: 'Comment' }), { key: 'Escape' })
        expect(screen.queryByTestId('comment-box')).toBeNull()
        expect(useChangesState.getState().sessions[SESSION]?.drafts ?? []).toHaveLength(0)
    })

    test('Edit and Delete change a draft', () => {
        renderTab()
        pickLines(3)
        fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), {
            target: { value: 'first' },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        fireEvent.click(screen.getByRole('button', { name: 'More for comment' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
        fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), {
            target: { value: 'second' },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
        expect(screen.getByTestId('review-draft').textContent).toContain('second')
        // a click on the text edits too
        fireEvent.click(screen.getByRole('button', { name: 'second' }))
        expect(
            (screen.getByRole('textbox', { name: 'Comment' }) as HTMLTextAreaElement).value
        ).toBe('second')
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        fireEvent.click(screen.getByRole('button', { name: 'More for comment' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
        expect(screen.queryByTestId('review-draft')).toBeNull()
        expect(screen.queryByRole('button', { name: /^Review/ })).toBeNull()
    })

    test('Send to December gives the chat one review and clears the drafts', () => {
        const sent: unknown[] = []
        const stop = onReviewSendRequest(SESSION, (review) => sent.push(review))
        renderTab()
        pickLines(3)
        fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), {
            target: { value: 'Keep the 404' },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        fireEvent.click(screen.getByRole('button', { name: /^Review/ }))
        fireEvent.change(screen.getByRole('textbox', { name: 'Review note' }), {
            target: { value: 'Run the tests' },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Send to December' }))
        stop()
        expect(sent).toEqual([
            {
                comments: [
                    {
                        path: 'src/auth.ts',
                        startLine: 41,
                        side: 'new',
                        quote: "if (!row) throw new AppError('Secret not found', 404)",
                        text: 'Keep the 404',
                    },
                ],
                note: 'Run the tests',
            },
        ])
        expect(screen.queryByTestId('review-draft')).toBeNull()
        expect(screen.queryByRole('dialog', { name: 'Review' })).toBeNull()
    })

    test('with no chat to take it, the review stays and says so', () => {
        renderTab()
        pickLines(3)
        fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), {
            target: { value: 'x' },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        fireEvent.click(screen.getByRole('button', { name: /^Review/ }))
        fireEvent.click(screen.getByRole('button', { name: 'Send to December' }))
        expect(screen.getByText('Could not send. Open the chat and try again.')).not.toBeNull()
        expect(screen.getByTestId('review-draft')).not.toBeNull()
    })

    test('Comment on file in the ⋯ menu opens a box under the header', () => {
        renderTab()
        fireEvent.click(screen.getByRole('button', { name: 'More for page.tsx' }))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Comment on file' }))
        fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), {
            target: { value: 'Split this file' },
        })
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        const draft = screen.getByTestId('review-draft')
        expect(draft.textContent).toContain('File')
        expect(useChangesState.getState().sessions[SESSION]!.drafts[0]).toMatchObject({
            path: 'src/page.tsx',
            text: 'Split this file',
        })
    })
})

describe('viewed and collapse', () => {
    test('Viewed closes the file and counts it; a new edit clears the tick and opens it', () => {
        renderTab()
        const page = fileOf('src/page.tsx')
        fireEvent.click(page.querySelector('[role="checkbox"]')!)
        expect(page.getAttribute('data-expanded')).toBe('false')
        expect(page.getAttribute('data-viewed')).toBe('true')
        expect(screen.getByTestId('viewed-count').textContent).toContain('1 of 2 viewed')
        act(() => {
            useAppStore.setState({ gitDiff: `${EDIT}${SECOND_CHANGED}` })
        })
        const changed = fileOf('src/page.tsx')
        expect(changed.getAttribute('data-viewed')).toBe('false')
        expect(changed.getAttribute('data-expanded')).toBe('true')
    })

    test('the icon button closes and opens all files; Alt+click on a chevron does too', () => {
        renderTab()
        fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
        expect(fileOf('src/auth.ts').getAttribute('data-expanded')).toBe('false')
        expect(fileOf('src/page.tsx').getAttribute('data-expanded')).toBe('false')
        const chevron = fileOf('src/auth.ts').querySelector('button[aria-expanded]')!
        fireEvent.click(chevron, { altKey: true })
        expect(fileOf('src/auth.ts').getAttribute('data-expanded')).toBe('true')
        expect(fileOf('src/page.tsx').getAttribute('data-expanded')).toBe('true')
    })

    test('open and closed files are kept for the session', () => {
        renderTab()
        fireEvent.click(fileOf('src/auth.ts').querySelector('button[aria-expanded]')!)
        cleanup()
        useChangesState.setState({ sessions: {} })
        renderTab()
        expect(fileOf('src/auth.ts').getAttribute('data-expanded')).toBe('false')
    })
})

describe('the ⋯ menu of a file', () => {
    test('before a push the GitHub rows are grey and say Not pushed', () => {
        renderTab({ id: SESSION, repoUrl: 'https://github.com/acme/app' })
        fireEvent.click(screen.getByRole('button', { name: 'More for auth.ts' }))
        const host = screen.getByRole('menuitem', { name: /Open on GitHub/ })
        expect(host.getAttribute('aria-disabled')).toBe('true')
        expect(host.textContent).toContain('Not pushed')
        expect(screen.getByRole('menuitem', { name: 'Copy diff' })).not.toBeNull()
        expect(screen.getByRole('menuitem', { name: 'Copy path' })).not.toBeNull()
    })

    test('with the pull request branch the rows link to the file', () => {
        renderTab({
            id: SESSION,
            repoUrl: 'https://github.com/acme/app',
            prNumber: 7,
            prBranch: 'december/fix',
        })
        fireEvent.click(screen.getByRole('button', { name: 'More for auth.ts' }))
        expect(screen.getByRole('menuitem', { name: 'Open on GitHub' }).getAttribute('href')).toBe(
            'https://github.com/acme/app/blob/december/fix/src/auth.ts#L41'
        )
        expect(
            screen
                .getByRole('menuitem', { name: 'Open in VS Code for the Web' })
                .getAttribute('href')
        ).toBe('https://vscode.dev/github/acme/app/blob/december/fix/src/auth.ts')
    })

    test('a session with no repository shows no host rows', () => {
        renderTab({ id: SESSION })
        fireEvent.click(screen.getByRole('button', { name: 'More for auth.ts' }))
        expect(screen.queryByRole('menuitem', { name: /GitHub/ })).toBeNull()
        expect(screen.getByRole('menuitem', { name: 'Open in Editor' })).not.toBeNull()
    })
})

describe('hidden lines', () => {
    test('a paused sandbox is not woken: the tab says so', () => {
        const read = mock(() => Promise.resolve({ path: 'src/auth.ts', content: '' }))
        const real = sessionFilesAPI.getSessionFile
        sessionFilesAPI.getSessionFile = read as never
        renderTab({ id: SESSION, sandboxStatus: 'PAUSED' })
        const button = fileOf('src/auth.ts').querySelector('button[aria-label^="Show"]')!
        fireEvent.click(button)
        expect(screen.getByText('Sandbox paused')).not.toBeNull()
        expect(read).not.toHaveBeenCalled()
        sessionFilesAPI.getSessionFile = real
    })

    test('a running sandbox: the lines above the hunk come in', async () => {
        const content = Array.from({ length: 45 }, (_, i) => `row_${i + 1}`).join('\n')
        const read = mock(() => Promise.resolve({ path: 'src/auth.ts', content }))
        const real = sessionFilesAPI.getSessionFile
        sessionFilesAPI.getSessionFile = read as never
        renderTab({ id: SESSION, sandboxStatus: 'RUNNING' })
        const button = fileOf('src/auth.ts').querySelector('button[aria-label^="Show"]')!
        await act(async () => {
            fireEvent.click(button)
            await Promise.resolve()
        })
        expect(read).toHaveBeenCalledWith(SESSION, 'src/auth.ts')
        expect(await screen.findByText('row_39')).not.toBeNull()
        expect(screen.getByText('row_20')).not.toBeNull()
        expect(screen.queryByText('row_19')).toBeNull()
        sessionFilesAPI.getSessionFile = real
    })
})

describe('phones', () => {
    test('a tap on a line number opens the comment sheet', () => {
        setPhone(true)
        renderTab()
        fireEvent.click(lineRow(3).querySelectorAll('div')[2]!)
        expect(screen.getByRole('textbox', { name: 'Comment' })).not.toBeNull()
        expect(screen.getAllByText('Line 41').length).toBeGreaterThan(0)
    })
})
