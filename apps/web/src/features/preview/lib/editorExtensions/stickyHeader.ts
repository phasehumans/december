import { foldNodeProp, syntaxTree } from '@codemirror/language'
import { EditorSelection, type EditorState, type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { highlightTree, type Highlighter } from '@lezer/highlight'

import { RULER_WIDTH } from './ruler'

type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>['resolveInner']>

export const MAX_STICKY_LINES = 3

/**
 * the lines that open the blocks (function, class, object: anything that folds) the line
 * at `pos` is inside, outermost first, at most 3 (the innermost ones)
 */
export const enclosingOpenerLines = (state: EditorState, pos: number): number[] => {
    const doc = state.doc
    const line = doc.lineAt(pos).number
    const lines: number[] = []
    for (
        let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1);
        node;
        node = node.parent
    ) {
        if (!node.type.prop(foldNodeProp)) continue
        const opener = doc.lineAt(node.from).number
        if (opener >= line || doc.lineAt(node.to).number < line) continue
        if (!lines.includes(opener)) lines.push(opener)
    }
    return lines.sort((a, b) => a - b).slice(-MAX_STICKY_LINES)
}

/** one line as spans with the token classes of the highlighter */
const renderLine = (state: EditorState, number: number, highlighter: Highlighter) => {
    const line = state.doc.line(number)
    const box = document.createElement('span')
    box.className = 'cm-sticky-text'
    let at = line.from
    const put = (to: number, classes: string) => {
        if (to <= at) return
        const text = state.sliceDoc(at, to)
        if (classes) {
            const span = document.createElement('span')
            span.className = classes
            span.textContent = text
            box.appendChild(span)
        } else {
            box.appendChild(document.createTextNode(text))
        }
        at = to
    }
    highlightTree(
        syntaxTree(state),
        highlighter,
        (from, to, classes) => {
            put(Math.max(from, line.from), '')
            put(Math.min(to, line.to), classes)
        },
        line.from,
        line.to
    )
    put(line.to, '')
    return box
}

/**
 * CA8: the lines that open the function, class or object the top line is in stay pinned
 * at the top of the code (up to 3, from the syntax tree) with a small shadow; a click goes
 * to the line.
 */
export const stickyHeader = (highlighter: Highlighter): Extension =>
    ViewPlugin.fromClass(
        class {
            dom: HTMLDivElement
            view: EditorView
            shown = ''
            onScroll: () => void

            constructor(view: EditorView) {
                this.view = view
                this.dom = document.createElement('div')
                this.dom.className = 'cm-sticky'
                this.dom.dataset.testid = 'editor-sticky'
                this.dom.style.display = 'none'
                view.dom.appendChild(this.dom)
                this.onScroll = () => this.draw()
                view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true })
                this.draw()
            }

            update(update: ViewUpdate) {
                if (update.docChanged || update.viewportChanged || update.geometryChanged) {
                    this.shown = ''
                    // the layout can not be read during an update: after it
                    update.view.requestMeasure({
                        key: this,
                        read: () => this.lines(),
                        write: (lines) => this.render(lines),
                    })
                }
            }

            lines(): number[] {
                const view = this.view
                const scroller = view.scrollDOM
                if (scroller.scrollTop <= 0) return []
                const top = scroller.getBoundingClientRect().top - view.documentTop
                const lineHeight = view.defaultLineHeight
                let lines: number[] = []
                // the pinned lines cover the first lines: look under them once more
                for (let pass = 0; pass < 2; pass += 1) {
                    // a line more than half scrolled away counts as gone
                    const block = view.lineBlockAtHeight(top + (lines.length + 0.5) * lineHeight)
                    lines = enclosingOpenerLines(view.state, block.from)
                }
                return lines
            }

            draw() {
                this.render(this.lines())
            }

            render(lines: number[]) {
                const view = this.view
                const key = lines.join(',')
                if (key === this.shown) return
                this.shown = key
                if (lines.length === 0) {
                    this.dom.style.display = 'none'
                    this.dom.replaceChildren()
                    return
                }
                const gutters = view.dom.querySelector<HTMLElement>('.cm-gutters')
                const gutterWidth = gutters?.offsetWidth ?? 0
                // the number lines up with the line numbers' column
                const numbers = view.dom.querySelector<HTMLElement>('.cm-lineNumbers')
                const numbersEnd = numbers ? numbers.offsetLeft + numbers.offsetWidth : gutterWidth
                const numberPad = Math.max(gutterWidth - numbersEnd, 0) + 12
                const rows = lines.map((number) => {
                    const row = document.createElement('div')
                    row.className = 'cm-sticky-line'
                    row.title = `Line ${number}`
                    const gutter = document.createElement('span')
                    gutter.className = 'cm-sticky-number'
                    gutter.style.width = `${gutterWidth}px`
                    gutter.style.paddingRight = `${numberPad}px`
                    gutter.textContent = String(number)
                    row.append(gutter, renderLine(view.state, number, highlighter))
                    row.addEventListener('mousedown', (event) => {
                        event.preventDefault()
                        const at = view.state.doc.line(number).from
                        view.dispatch({
                            selection: EditorSelection.cursor(at),
                            effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: 4 }),
                        })
                        view.focus()
                    })
                    return row
                })
                this.dom.replaceChildren(...rows)
                this.dom.style.display = ''
            }

            destroy() {
                this.view.scrollDOM.removeEventListener('scroll', this.onScroll)
                this.dom.remove()
            }
        }
    )

export const stickyTheme = EditorView.theme({
    '.cm-sticky': {
        position: 'absolute',
        top: '0',
        left: '0',
        right: `${RULER_WIDTH}px`,
        zIndex: '2',
        backgroundColor: 'var(--ws-bg, #191919)',
        boxShadow: '0 4px 8px -4px rgba(0, 0, 0, 0.8)',
        fontFamily: '"Geist Mono", ui-monospace, monospace',
        lineHeight: '1.65',
        overflow: 'hidden',
    },
    '.cm-sticky-line': {
        display: 'flex',
        whiteSpace: 'pre',
        cursor: 'pointer',
    },
    '.cm-sticky-line:hover': { backgroundColor: 'rgba(255, 255, 255, 0.03)' },
    '.cm-sticky-number': {
        flex: 'none',
        boxSizing: 'border-box',
        textAlign: 'right',
        fontSize: '12px',
        color: '#6B7280',
    },
    '.cm-sticky-text': { paddingLeft: '4px', color: '#D6D5D4' },
})
