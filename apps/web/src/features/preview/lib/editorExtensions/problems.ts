import { setDiagnostics, type Diagnostic } from '@codemirror/lint'
import { EditorView } from '@codemirror/view'

import type { EditorState, TransactionSpec } from '@codemirror/state'

/** one problem of the project check (LS2), as POST /session/:id/check gives it */
export interface EditorProblem {
    path: string
    line: number
    column: number
    severity: 'error' | 'warning'
    message: string
    source: 'tsc' | 'eslint' | 'ruff' | 'go vet'
    code: string | null
}

/** "ts(2322)", "eslint(no-explicit-any)", "ruff(E501)", "go vet": the grey part of a row */
export const problemSource = (problem: Pick<EditorProblem, 'source' | 'code'>): string => {
    const { source, code } = problem
    const name = source === 'tsc' ? 'ts' : source
    if (!code) return name
    const clean = source === 'tsc' ? code.replace(/^TS/i, '') : code
    return `${name}(${clean})`
}

/** where a problem sits in a text: its line and column, to the end of the word there */
const problemRange = (state: EditorState, problem: EditorProblem) => {
    const doc = state.doc
    const line = doc.line(Math.min(Math.max(problem.line, 1), doc.lines))
    const from = Math.min(line.from + Math.max(problem.column - 1, 0), line.to)
    const rest = state.sliceDoc(from, line.to)
    const word = /^[\p{L}\p{N}_$]+/u.exec(rest)?.[0].length ?? 0
    const to = word > 0 ? from + word : Math.min(from + 1, line.to)
    return { from, to: Math.max(to, from) }
}

/** the problems of one file as CodeMirror diagnostics (red error / amber warning) */
export const problemDiagnostics = (state: EditorState, problems: EditorProblem[]): Diagnostic[] =>
    problems.map((problem) => ({
        ...problemRange(state, problem),
        severity: problem.severity,
        message: problem.message,
        source: problemSource(problem),
    }))

/** the transaction that shows a file's problems in the editor */
export const problemsTransaction = (
    state: EditorState,
    problems: EditorProblem[]
): TransactionSpec => setDiagnostics(state, problemDiagnostics(state, problems))

const wavy = (color: string) =>
    `url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="6" height="3">${encodeURIComponent(
        `<path d="m0 2.5 l2 -1.5 l1 0 l2 1.5 l1 0" stroke="${color}" fill="none" stroke-width=".8"/>`
    )}</svg>')`

/** the problems' wavy lines and hover card in the editor's colours */
export const problemsTheme = EditorView.theme({
    '.cm-lintRange-error': { backgroundImage: wavy('#F87171') },
    '.cm-lintRange-warning': { backgroundImage: wavy('#E2C08D') },
    '.cm-lintRange-active': { backgroundColor: 'rgba(255, 255, 255, 0.04)' },
    // U9-B: the session ⋯ menu look
    '.cm-tooltip.cm-tooltip-lint': {
        backgroundColor: '#1E1E1E',
        border: '1px solid #2E2D2C',
        borderRadius: '12px',
        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.6)',
        overflow: 'hidden',
        fontFamily: 'Geist, ui-sans-serif, sans-serif',
        fontSize: '13px',
        color: '#D6D5D4',
        maxWidth: '520px',
    },
    '.cm-diagnostic': { padding: '6px 12px', borderLeft: 'none' },
    '.cm-diagnostic-error': { borderLeft: 'none' },
    '.cm-diagnostic-warning': { borderLeft: 'none' },
    '.cm-diagnosticSource': {
        fontSize: '11.5px',
        opacity: '1',
        color: '#7B7A79',
        marginTop: '2px',
    },
    '.cm-lintPoint-error:after': { borderBottomColor: '#F87171' },
    '.cm-lintPoint-warning:after': { borderBottomColor: '#E2C08D' },
})
