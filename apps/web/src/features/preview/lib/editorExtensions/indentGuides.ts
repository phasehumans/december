import { getIndentUnit } from '@codemirror/language'
import { RangeSetBuilder, type EditorState, type Extension } from '@codemirror/state'
import {
    Decoration,
    ViewPlugin,
    type DecorationSet,
    type EditorView,
    type ViewUpdate,
} from '@codemirror/view'

const GUIDE_COLOR = '#2C2C2C'
// the left padding of a line (the theme's .cm-line), where column 0 starts
const LINE_LEFT_PX = 4
const MAX_LEVELS = 16

/** the columns of a line's leading white space; null for a blank line */
const indentColumns = (text: string, tabSize: number): number | null => {
    let columns = 0
    for (const ch of text) {
        if (ch === ' ') columns += 1
        else if (ch === '\t') columns += tabSize - (columns % tabSize)
        else return columns
    }
    return null
}

/** the indent of each line in a range: a blank line takes the smaller of its neighbours */
export const indentLevels = (data: {
    lines: string[]
    unit: number
    tabSize: number
}): number[] => {
    const { lines, unit, tabSize } = data
    const columns = lines.map((text) => indentColumns(text, tabSize))
    const levels = columns.map((value) => (value === null ? null : Math.floor(value / unit)))
    const result: number[] = []
    for (let index = 0; index < levels.length; index += 1) {
        const level = levels[index]
        if (level !== null) {
            result.push(level)
            continue
        }
        let before = 0
        for (let back = index - 1; back >= 0; back -= 1) {
            const value = levels[back]
            if (value !== null) {
                before = value
                break
            }
        }
        let after = 0
        for (let next = index + 1; next < levels.length; next += 1) {
            const value = levels[next]
            if (value !== null) {
                after = value
                break
            }
        }
        result.push(Math.min(before, after))
    }
    return result
}

const lineStyle = (levels: number, unitChars: number) => {
    const count = Math.min(levels, MAX_LEVELS)
    const images = Array.from(
        { length: count },
        () => `linear-gradient(${GUIDE_COLOR},${GUIDE_COLOR})`
    ).join(',')
    const positions = Array.from(
        { length: count },
        (_, level) => `calc(${LINE_LEFT_PX}px + ${level * unitChars}ch) 0`
    ).join(',')
    return `background-image:${images};background-size:1px 100%;background-repeat:no-repeat;background-position:${positions}`
}

const buildGuides = (view: EditorView): DecorationSet => {
    const state: EditorState = view.state
    const unitText = getIndentUnit(state)
    const tabSize = state.tabSize
    const unit = Math.max(1, unitText)
    const builder = new RangeSetBuilder<Decoration>()
    for (const { from, to } of view.visibleRanges) {
        const first = state.doc.lineAt(from).number
        const last = state.doc.lineAt(to).number
        // a few lines around the range, so a blank line at its edge sees its neighbours
        const start = Math.max(1, first - 50)
        const end = Math.min(state.doc.lines, last + 50)
        const texts: string[] = []
        for (let number = start; number <= end; number += 1) {
            texts.push(state.doc.line(number).text)
        }
        const levels = indentLevels({ lines: texts, unit, tabSize })
        for (let number = first; number <= last; number += 1) {
            const level = levels[number - start]
            if (!level) continue
            const line = state.doc.line(number)
            builder.add(
                line.from,
                line.from,
                Decoration.line({ attributes: { style: lineStyle(level, unit) } })
            )
        }
    }
    return builder.finish()
}

/** CA2: a 1px line in the border grey at each indent level of a line */
export const indentGuides = (): Extension =>
    ViewPlugin.fromClass(
        class {
            decorations: DecorationSet
            constructor(view: EditorView) {
                this.decorations = buildGuides(view)
            }
            update(update: ViewUpdate) {
                if (
                    update.docChanged ||
                    update.viewportChanged ||
                    update.startState.tabSize !== update.state.tabSize ||
                    getIndentUnit(update.startState) !== getIndentUnit(update.state)
                ) {
                    this.decorations = buildGuides(update.view)
                }
            }
        },
        { decorations: (plugin) => plugin.decorations }
    )
