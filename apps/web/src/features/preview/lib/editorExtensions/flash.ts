import { RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'

// above this many line pairs the middle of a change is not diffed: all of it flashes
const DIFF_LIMIT = 1_000_000

/**
 * the lines of `next` (1-based) that are new or changed against `prev`: same lines at the
 * start and the end are skipped, the middle is diffed line by line (longest common run)
 */
export const changedLineNumbers = (prev: string, next: string): number[] => {
    if (prev === next) return []
    const a = prev.split('\n')
    const b = next.split('\n')
    let start = 0
    while (start < a.length && start < b.length && a[start] === b[start]) start += 1
    let endA = a.length
    let endB = b.length
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
        endA -= 1
        endB -= 1
    }
    const midA = a.slice(start, endA)
    const midB = b.slice(start, endB)
    if (midB.length === 0) return []
    const all = () => midB.map((_, index) => start + index + 1)
    if (midA.length === 0 || midA.length * midB.length > DIFF_LIMIT) return all()
    // longest common subsequence of the middle lines
    const rows = midA.length + 1
    const cols = midB.length + 1
    const table = new Uint32Array(rows * cols)
    for (let i = midA.length - 1; i >= 0; i -= 1) {
        for (let j = midB.length - 1; j >= 0; j -= 1) {
            table[i * cols + j] =
                midA[i] === midB[j]
                    ? table[(i + 1) * cols + j + 1] + 1
                    : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1])
        }
    }
    const changed: number[] = []
    let i = 0
    let j = 0
    while (j < midB.length) {
        if (i < midA.length && midA[i] === midB[j]) {
            i += 1
            j += 1
        } else if (i < midA.length && table[(i + 1) * cols + j] >= table[i * cols + j + 1]) {
            i += 1
        } else {
            changed.push(start + j + 1)
            j += 1
        }
    }
    return changed
}

/** AG2-C: lines that get the blue wash; an empty list takes it away */
export const setFlashLines = StateEffect.define<number[]>()

const flashLine = Decoration.line({ class: 'cm-december-flash' })

export const flashField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update: (value, tr) => {
        let next = value.map(tr.changes)
        for (const effect of tr.effects) {
            if (!effect.is(setFlashLines)) continue
            const builder = new RangeSetBuilder<Decoration>()
            const doc = tr.state.doc
            for (const number of [...new Set(effect.value)].sort((x, y) => x - y)) {
                if (number < 1 || number > doc.lines) continue
                const line = doc.line(number)
                builder.add(line.from, line.from, flashLine)
            }
            next = builder.finish()
        }
        return next
    },
    provide: (field) => EditorView.decorations.from(field),
})

/** the flashed lines by number, for the ruler */
export const flashedLines = (view: EditorView): number[] => {
    const set = view.state.field(flashField, false)
    if (!set) return []
    const lines: number[] = []
    const cursor = set.iter()
    while (cursor.value) {
        lines.push(view.state.doc.lineAt(cursor.from).number)
        cursor.next()
    }
    return lines
}

export const FLASH_MS = 2000

/** AG2-C: the wash of the lines December just changed, gone after 2 s */
export const flashExtension = (): Extension => [
    flashField,
    EditorView.baseTheme({
        '.cm-december-flash': {
            animation: `cm-december-flash ${FLASH_MS}ms ease-out forwards`,
        },
        '@keyframes cm-december-flash': {
            from: { backgroundColor: '#87B2F41f' },
            to: { backgroundColor: 'transparent' },
        },
    }),
]
