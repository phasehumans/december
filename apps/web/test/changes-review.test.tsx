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
const { changedWords, withWordMarks, hiddenGaps, gapLines, gapHiddenCount, fileLinks } =
    await import('../src/features/preview/utils/diffView')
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

/** X1-A: files start closed; these tests read the diffs, so they open them as a user would */
const expandAll = () => {
    const button = screen.queryByRole('button', { name: 'Expand all' })
    if (button) fireEvent.click(button)
}

const renderTab = (session?: Record<string, unknown>, opts: { open?: boolean } = {}) => {
    const client = new QueryClient()
    if (session) client.setQueryData(['session', SESSION], session)
    const result = render(
        <QueryClientProvider client={client}>
            <ChangesWorkspace />
        </QueryClientProvider>
    )
    if (opts.open !== false) expandAll()
    return result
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

    test('hidden lines: above a hunk next to it, after the last hunk from its end', () => {
        const lines = parseUnifiedGitDiff(EDIT)[0]!.lines
        const gaps = hiddenGaps(lines)
        expect(gaps).toEqual([
            { hunkIndex: 0, fromNew: 1, toNew: 39, shift: 0 },
            { hunkIndex: -1, fromNew: 44, toNew: null, shift: 0 },
        ])
        const file = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`)
        const above = gapLines(gaps[0]!, file, { up: 20, down: 0 }).bottom
        expect(above[0]!.newLine).toBe(20)
        expect(above[above.length - 1]!.newLine).toBe(39)
        expect(gapHiddenCount(gaps[0]!, file.length, { up: 20, down: 0 })).toBe(19)
        const after = gapLines(gaps[1]!, file, { up: 0, down: 20 }).top
        expect(after.map((line) => line.newLine)).toEqual([44, 45, 46, 47, 48, 49, 50])
        expect(gapHiddenCount(gaps[1]!, file.length, { up: 0, down: 20 })).toBe(0)
        expect(gapHiddenCount(gaps[1]!, null, { up: 0, down: 0 })).toBeNull()
    })

    test('hidden lines from both ends never overlap (UF)', () => {
        const gap = { hunkIndex: 5, fromNew: 10, toNew: 59, shift: 0 }
        const file = Array.from({ length: 80 }, (_, i) => `line ${i + 1}`)
        const { top, bottom } = gapLines(gap, file, { up: 20, down: 20 })
        expect(top.map((line) => line.newLine)).toEqual(
            Array.from({ length: 20 }, (_, i) => 10 + i)
        )
        expect(bottom[0]!.newLine).toBe(40)
        expect(bottom.at(-1)!.newLine).toBe(59)
        expect(gapHiddenCount(gap, 80, { up: 20, down: 20 })).toBe(10)
        // asking for more than is hidden shows each line once
        const all = gapLines(gap, file, { up: 40, down: 40 })
        expect(all.top.length + all.bottom.length).toBe(50)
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
        // the lines are in the placeholder (CB3-B)
        expect(box.getAttribute('placeholder')).toBe('Comment on line 41')
        fireEvent.change(box, { target: { value: 'Keep the 404' } })
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        expect(screen.getByTestId('review-draft').textContent).toContain('Keep the 404')
        // the box turns read only (CM1-B): its state, not its line, which its place shows (CM2-B)
        expect(screen.getByTestId('review-draft').textContent).toContain('Pending')
        expect(screen.getByTestId('review-draft').textContent).not.toContain('Line 41')
        expect(screen.getByRole('button', { name: /^Review/ }).textContent).toContain('1')
        // kept in this browser for the session (CM3-A)
        expect(window.localStorage.getItem(`december.changes.${SESSION}`)).toContain('Keep the 404')
    })

    test('a drag over the line numbers picks a range', () => {
        renderTab()
        pickLines(1, 4)
        expect(screen.getByRole('textbox', { name: 'Comment' }).getAttribute('placeholder')).toBe(
            'Comment on lines 40-42'
        )
    })

    test('Esc closes the box and keeps nothing', () => {
        renderTab()
        pickLines(1)
        fireEvent.keyDown(screen.getByRole('textbox', { name: 'Comment' }), { key: 'Escape' })
        expect(screen.queryByTestId('comment-box')).toBeNull()
        expect(useChangesState.getState().sessions[SESSION]?.drafts ?? []).toHaveLength(0)
    })

    test('Edit and Discard change a draft', () => {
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
        fireEvent.click(screen.getByRole('menuitem', { name: 'Discard' }))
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
        expect(draft.textContent).toContain('Whole file')
        expect(useChangesState.getState().sessions[SESSION]!.drafts[0]).toMatchObject({
            path: 'src/page.tsx',
            text: 'Split this file',
        })
    })
})

describe('comment section round 2 (5NgPzDaVfpEkD9d2u9jx98)', () => {
    const typeIn = (text: string) =>
        fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), {
            target: { value: text },
        })

    test('Cancel with text asks first; Keep keeps it, Discard drops it (BX2-A)', () => {
        renderTab()
        pickLines(3)
        typeIn('half a thought')
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        expect(screen.getByText('Discard this comment?')).not.toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
        expect(
            (screen.getByRole('textbox', { name: 'Comment' }) as HTMLTextAreaElement).value
        ).toBe('half a thought')
        fireEvent.keyDown(screen.getByRole('textbox', { name: 'Comment' }), { key: 'Escape' })
        fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
        expect(screen.queryByTestId('comment-box')).toBeNull()
        expect(useChangesState.getState().sessions[SESSION]?.composing ?? {}).toEqual({})
    })

    test('typed text comes back after the file closes and opens (BX1)', async () => {
        renderTab()
        pickLines(3)
        typeIn('keep me')
        const chevron = () => fileOf('src/auth.ts').querySelector('button[aria-expanded]')!
        fireEvent.click(chevron())
        expect(screen.queryByTestId('comment-box')).toBeNull()
        expect(
            useChangesState.getState().sessions[SESSION]!.composing['src/auth.ts']
        ).toMatchObject({ startLine: 41, text: 'keep me' })
        fireEvent.click(chevron())
        const box = screen.getByRole('textbox', { name: 'Comment' }) as HTMLTextAreaElement
        expect(box.value).toBe('keep me')
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        expect(useChangesState.getState().sessions[SESSION]!.composing).toEqual({})
    })

    test('Send now sends one comment, leaves it dimmed and says Sent (SN1-B, AF-B, SN3-A)', () => {
        const sent: unknown[] = []
        const stop = onReviewSendRequest(SESSION, (review) => sent.push(review))
        renderTab()
        pickLines(3)
        typeIn('Keep the 404')
        fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
        stop()
        expect(sent).toHaveLength(1)
        expect((sent[0] as { comments: unknown[] }).comments).toHaveLength(1)
        expect(screen.queryByTestId('review-draft')).toBeNull()
        const note = screen.getByTestId('review-sent')
        expect(note.textContent).toContain('Keep the 404')
        expect(note.textContent).toContain('Sent')
        expect(note.textContent).not.toContain('Line 41')
        // a sent comment has no Edit or Delete, only View in chat (CM4-B)
        expect(
            within(note)
                .getAllByRole('button')
                .map((b) => b.textContent)
        ).toEqual(['View in chat'])
        expect(screen.getByRole('status').textContent).toBe('Sent')
    })

    test('Send now shows only while no review is started', () => {
        renderTab()
        pickLines(3)
        typeIn('first')
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        pickLines(1)
        expect(screen.queryByRole('button', { name: 'Send now' })).toBeNull()
    })

    test("a new review replaces the last review's sent notes (AF-B)", () => {
        const stop = onReviewSendRequest(SESSION, () => {})
        renderTab()
        pickLines(3)
        typeIn('old one')
        fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
        pickLines(1)
        typeIn('new one')
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        fireEvent.click(screen.getByRole('button', { name: /^Review/ }))
        fireEvent.click(screen.getByRole('button', { name: 'Send to December' }))
        stop()
        const notes = screen.getAllByTestId('review-sent')
        expect(notes).toHaveLength(1)
        expect(notes[0]!.textContent).toContain('new one')
    })

    test('the lines of a saved comment keep the grey marker (CM3-B)', () => {
        renderTab()
        pickLines(3)
        typeIn('Keep the 404')
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        const bar = lineRow(3).querySelector('div')!
        expect(bar.className).toContain('shadow-[inset_2px_0_0_#8E8D8C]')
        expect(lineRow(1).querySelector('div')!.className).not.toContain('inset_2px')
    })

    test('View in chat on a sent comment scrolls to its review card (CM4-B)', async () => {
        const stop = onReviewSendRequest(SESSION, () => {})
        const card = document.createElement('div')
        card.setAttribute('data-testid', 'review-card')
        card.textContent = 'Review · 1 comment Keep the 404'
        let scrolled = false
        card.scrollIntoView = () => {
            scrolled = true
        }
        document.body.appendChild(card)
        renderTab()
        pickLines(3)
        typeIn('Keep the 404')
        fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
        stop()
        fireEvent.click(screen.getByRole('button', { name: 'View in chat' }))
        await new Promise((resolve) => setTimeout(resolve, 220))
        expect(scrolled).toBe(true)
        card.remove()
    })

    test('the review panel: × deletes one comment, Send sits under the note (RV2-B, RV3-B)', () => {
        renderTab()
        pickLines(3)
        typeIn('first')
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        pickLines(1)
        typeIn('second')
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        fireEvent.click(screen.getByRole('button', { name: /^Review/ }))
        const panel = screen.getByRole('dialog', { name: 'Review' })
        const buttons = within(panel).getAllByRole('button')
        expect(buttons.at(-1)!.textContent).toBe('Send to December')
        fireEvent.click(
            within(panel).getByRole('button', { name: 'Discard comment on auth.ts:41' })
        )
        expect(screen.getAllByTestId('review-draft')).toHaveLength(1)
        expect(screen.getByRole('button', { name: /^Review/ }).textContent).toBe('Review1')
    })

    test('the hunk row: only the name git gives, and the hidden-lines button (DB2-B, UF)', () => {
        renderTab()
        const hunk = within(fileOf('src/auth.ts')).getAllByTestId('diff-hunk')[0]!
        expect(hunk.textContent).toBe('export const login')
        // 39 lines above the first hunk: only up, 20 at a time
        expect(within(hunk).getByRole('button', { name: 'Show 20 lines above' })).not.toBeNull()
        expect(within(hunk).queryByRole('button', { name: 'Show 20 lines below' })).toBeNull()
    })

    test('Discard in the review panel asks, then drops every draft (SN2-A)', () => {
        renderTab()
        pickLines(3)
        typeIn('x')
        fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
        fireEvent.click(screen.getByRole('button', { name: /^Review/ }))
        fireEvent.click(screen.getByRole('button', { name: 'Discard all' }))
        expect(screen.getByText('Discard 1 comment?')).not.toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
        expect(screen.queryByTestId('review-draft')).toBeNull()
        expect(screen.queryByRole('button', { name: /^Review/ })).toBeNull()
    })

    test('a place in the chat card asks Changes for its line (CH2)', async () => {
        const { peekWorkspaceChangesLine, peekWorkspaceChangesPath, clearWorkspaceTabRequest } =
            await import('../src/features/preview/lib/workspaceTabRequest')
        render(
            <ReviewCard
                review={{
                    comments: [
                        { path: 'src/auth.ts', startLine: 41, side: 'new', text: 'a' },
                        { path: 'src/page.tsx', text: 'b' },
                    ],
                }}
            />
        )
        fireEvent.click(screen.getByRole('button', { name: 'auth.ts:41' }))
        expect(peekWorkspaceChangesPath()).toBe('src/auth.ts')
        expect(peekWorkspaceChangesLine()).toEqual({ line: 41, side: 'new' })
        fireEvent.click(screen.getByRole('button', { name: 'page.tsx · Whole file' }))
        expect(peekWorkspaceChangesLine()).toBeNull()
        clearWorkspaceTabRequest()
    })

    test('a line asked for opens its file and is marked (CH2)', () => {
        const client = new QueryClient()
        render(
            <QueryClientProvider client={client}>
                <ChangesWorkspace focus={{ path: 'src/auth.ts', line: 41, side: 'new', id: 7 }} />
            </QueryClientProvider>
        )
        expect(lineRow(3).className).toContain('rgba(237,237,239,0.06)')
    })
})

describe('viewed and collapse', () => {
    test('Viewed closes the file and counts it; a new edit clears the tick, the file stays closed (X1-A)', () => {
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
        expect(changed.getAttribute('data-expanded')).toBe('false')
    })

    test('X1-A: every file starts closed and the switch says Expand all', () => {
        renderTab(undefined, { open: false })
        expect(fileOf('src/auth.ts').getAttribute('data-expanded')).toBe('false')
        expect(fileOf('src/page.tsx').getAttribute('data-expanded')).toBe('false')
        expect(screen.getByRole('button', { name: 'Expand all' })).not.toBeNull()
        // a file the user opens stays open for the session
        fireEvent.click(fileOf('src/auth.ts').querySelector('button[aria-expanded]')!)
        cleanup()
        renderTab(undefined, { open: false })
        expect(fileOf('src/auth.ts').getAttribute('data-expanded')).toBe('true')
        expect(fileOf('src/page.tsx').getAttribute('data-expanded')).toBe('false')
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
    const real = sessionFilesAPI.getSessionFileLines
    afterEach(() => {
        sessionFilesAPI.getSessionFileLines = real
    })
    /** a file of `lineCount` lines row_1, row_2, ... that gives the asked lines only */
    const fakeFile = (lineCount: number) =>
        mock((_id: string, path: string, from: number, to: number) =>
            Promise.resolve({
                path,
                from,
                lines: Array.from(
                    { length: Math.max(0, Math.min(to, lineCount) - from + 1) },
                    (_, i) => `row_${from + i}`
                ),
                lineCount,
                binary: false,
            })
        )
    const showButtons = () =>
        Array.from(fileOf('src/auth.ts').querySelectorAll('button[aria-label^="Show"]'))
    const click = async (button: Element) => {
        await act(async () => {
            fireEvent.click(button)
            await Promise.resolve()
        })
    }

    test('a paused sandbox is not woken: the tab says so', () => {
        const read = fakeFile(45)
        sessionFilesAPI.getSessionFileLines = read as never
        renderTab({ id: SESSION, sandboxStatus: 'PAUSED' })
        fireEvent.click(showButtons()[0]!)
        expect(screen.getByText('Computer paused')).not.toBeNull()
        expect(read).not.toHaveBeenCalled()
    })

    test('a running sandbox: only the lines above the hunk are read, then the next ones', async () => {
        const read = fakeFile(50_000)
        sessionFilesAPI.getSessionFileLines = read as never
        renderTab({ id: SESSION, sandboxStatus: 'RUNNING' })
        await click(showButtons()[0]!)
        expect(read.mock.calls).toEqual([[SESSION, 'src/auth.ts', 20, 39]])
        expect(await screen.findByText('row_39')).not.toBeNull()
        expect(screen.getByText('row_20')).not.toBeNull()
        expect(screen.queryByText('row_19')).toBeNull()

        await click(screen.getByRole('button', { name: 'Show 19 hidden lines' }))
        expect(read.mock.calls[1]).toEqual([SESSION, 'src/auth.ts', 1, 19])
        expect(await screen.findByText('row_1')).not.toBeNull()
        expect(screen.getByText('row_39')).not.toBeNull()
    })

    test('the end of the file: the line count says how many are left', async () => {
        renderTab({ id: SESSION, sandboxStatus: 'RUNNING' })
        const read = fakeFile(0)
        sessionFilesAPI.getSessionFileLines = read as never
        await click(showButtons().at(-1)!)
        const from = read.mock.calls[0]![2]
        cleanup()

        const longer = fakeFile(from + 24)
        sessionFilesAPI.getSessionFileLines = longer as never
        renderTab({ id: SESSION, sandboxStatus: 'RUNNING' })
        await click(showButtons().at(-1)!)
        expect(await screen.findByText(`row_${from + 19}`)).not.toBeNull()
        await click(screen.getByRole('button', { name: 'Show 5 hidden lines' }))
        expect(longer.mock.calls[1]).toEqual([SESSION, 'src/auth.ts', from + 20, from + 24])
        expect(await screen.findByText(`row_${from + 24}`)).not.toBeNull()
        expect(showButtons()).toHaveLength(1)
    })

    test('a read that failed says so and can be tried again', async () => {
        sessionFilesAPI.getSessionFileLines = mock(() => Promise.reject(new Error('gone'))) as never
        renderTab({ id: SESSION, sandboxStatus: 'RUNNING' })
        await click(showButtons()[0]!)
        expect(await screen.findByText('Could not read the file.')).not.toBeNull()

        sessionFilesAPI.getSessionFileLines = fakeFile(45) as never
        await click(showButtons()[0]!)
        expect(await screen.findByText('row_39')).not.toBeNull()
        expect(screen.queryByText('Could not read the file.')).toBeNull()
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

    test('the sheet takes one more line above or below (PH-B)', () => {
        setPhone(true)
        renderTab()
        fireEvent.click(lineRow(3).querySelectorAll('div')[2]!)
        // the line above is the deleted line 41: still line 41 on the new side
        fireEvent.click(screen.getByRole('button', { name: 'Add the line above' }))
        expect(screen.getAllByText('Line 41').length).toBeGreaterThan(0)
        fireEvent.click(screen.getByRole('button', { name: 'Add the line above' }))
        expect(screen.getAllByText('Lines 40-41').length).toBeGreaterThan(0)
        fireEvent.click(screen.getByRole('button', { name: 'Add the line below' }))
        expect(screen.getAllByText('Lines 40-42').length).toBeGreaterThan(0)
    })
})
