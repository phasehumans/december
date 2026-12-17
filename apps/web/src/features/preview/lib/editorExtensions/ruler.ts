import { forEachDiagnostic } from '@codemirror/lint'
import { getSearchQuery, searchPanelOpen } from '@codemirror/search'
import { EditorSelection, type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

import { changeBarLines, changeBarsField, type ChangeBarKind } from './changeBars'
import { flashedLines } from './flash'

export const RULER_WIDTH = 10
// a long file with thousands of hits: the ruler shows the first ones
const MAX_HITS = 2000

const BAR_COLORS: Record<ChangeBarKind, string> = {
    added: '#73C991',
    modified: '#E2C08D',
    deleted: '#F48771',
}

/** one mark of the ruler: a line, its colour and how it is stacked (later ones on top) */
export interface RulerMark {
    line: number
    color: string
    kind: 'change' | 'hit' | 'problem' | 'flash'
}

/** every mark of the ruler: change bars, find hits, problems and December's flashed lines */
export const rulerMarks = (view: EditorView): RulerMark[] => {
    const { state } = view
    const marks: RulerMark[] = []
    const bars = state.field(changeBarsField, false)
    if (bars) {
        for (const bar of changeBarLines(bars, state.doc)) {
            marks.push({ line: bar.line, color: BAR_COLORS[bar.kind], kind: 'change' })
        }
    }
    if (searchPanelOpen(state)) {
        const query = getSearchQuery(state)
        if (query.valid && query.search) {
            const cursor = query.getCursor(state)
            let count = 0
            let last = -1
            for (let step = cursor.next(); !step.done && count < MAX_HITS; step = cursor.next()) {
                count += 1
                const line = state.doc.lineAt(step.value.from).number
                if (line === last) continue
                last = line
                marks.push({ line, color: '#E8C08A', kind: 'hit' })
            }
        }
    }
    forEachDiagnostic(state, (diagnostic, from) => {
        marks.push({
            line: state.doc.lineAt(Math.min(from, state.doc.length)).number,
            color: diagnostic.severity === 'error' ? '#F87171' : '#E2C08D',
            kind: 'problem',
        })
    })
    for (const line of flashedLines(view)) marks.push({ line, color: '#87B2F4', kind: 'flash' })
    return marks
}

/** where a line sits on the ruler, 0-1 from its top */
const lineFraction = (view: EditorView, line: number) => {
    const doc = view.state.doc
    const at = doc.line(Math.min(Math.max(line, 1), doc.lines)).from
    const height = Math.max(view.contentHeight, 1)
    return Math.min(Math.max(view.lineBlockAt(at).top / height, 0), 1)
}

const goToLine = (view: EditorView, line: number) => {
    const doc = view.state.doc
    const at = doc.line(Math.min(Math.max(line, 1), doc.lines)).from
    view.dispatch({
        selection: EditorSelection.cursor(at),
        effects: EditorView.scrollIntoView(at, { y: 'center' }),
    })
    view.focus()
}

/**
 * CA7-B: a 10px ruler at the right edge of the code in place of the scrollbar: a 2px thumb
 * (the look of .chat-scrollbar) for the part in sight, 3px marks for changes, find hits, problems and December's
 * flashed lines. A click on a mark goes to its line; a click or drag elsewhere scrolls.
 */
export const rulerExtension = (): Extension => [
    ViewPlugin.fromClass(
        class {
            dom: HTMLDivElement
            thumb: HTMLDivElement
            marksBox: HTMLDivElement
            view: EditorView
            onScroll: () => void
            marksDirty = false

            constructor(view: EditorView) {
                this.view = view
                this.dom = document.createElement('div')
                this.dom.className = 'cm-ruler'
                this.dom.setAttribute('aria-hidden', 'true')
                this.dom.dataset.testid = 'editor-ruler'
                this.thumb = document.createElement('div')
                this.thumb.className = 'cm-ruler-thumb'
                this.marksBox = document.createElement('div')
                this.marksBox.className = 'cm-ruler-marks'
                this.dom.append(this.thumb, this.marksBox)
                view.dom.appendChild(this.dom)
                this.onScroll = () => this.drawThumb()
                view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true })
                this.dom.addEventListener('mousedown', this.onMouseDown)
                this.drawMarks()
                this.drawThumb()
            }

            update(update: ViewUpdate) {
                this.marksDirty ||=
                    update.docChanged ||
                    update.geometryChanged ||
                    update.heightChanged ||
                    update.viewportChanged ||
                    update.transactions.some((tr) => tr.effects.length > 0)
                // the layout is read after the update, not in it
                update.view.requestMeasure({
                    key: this,
                    read: () => null,
                    write: () => {
                        if (this.marksDirty) this.drawMarks()
                        this.marksDirty = false
                        this.drawThumb()
                    },
                })
            }

            drawThumb() {
                const scroller = this.view.scrollDOM
                const total = Math.max(scroller.scrollHeight, 1)
                const shown = scroller.clientHeight / total
                if (shown >= 1) {
                    this.thumb.style.display = 'none'
                    return
                }
                this.thumb.style.display = ''
                this.thumb.style.top = `${(scroller.scrollTop / total) * 100}%`
                this.thumb.style.height = `${Math.max(shown * 100, 2)}%`
            }

            drawMarks() {
                const marks = rulerMarks(this.view)
                const order = { change: 0, hit: 1, flash: 2, problem: 3 }
                marks.sort((a, b) => order[a.kind] - order[b.kind])
                const parts = document.createDocumentFragment()
                for (const mark of marks) {
                    const element = document.createElement('i')
                    element.className = `cm-ruler-mark cm-ruler-${mark.kind}`
                    element.dataset.line = String(mark.line)
                    element.style.top = `${lineFraction(this.view, mark.line) * 100}%`
                    element.style.background = mark.color
                    parts.appendChild(element)
                }
                this.marksBox.replaceChildren(parts)
            }

            onMouseDown = (event: MouseEvent) => {
                if (event.button !== 0) return
                event.preventDefault()
                const target = event.target as HTMLElement
                const line = target.dataset.line ? Number(target.dataset.line) : null
                if (line) {
                    goToLine(this.view, line)
                    return
                }
                const scrollTo = (clientY: number) => {
                    const box = this.dom.getBoundingClientRect()
                    const fraction = Math.min(
                        Math.max((clientY - box.top) / Math.max(box.height, 1), 0),
                        1
                    )
                    const scroller = this.view.scrollDOM
                    scroller.scrollTop =
                        fraction * scroller.scrollHeight - scroller.clientHeight / 2
                }
                scrollTo(event.clientY)
                const onMove = (move: MouseEvent) => scrollTo(move.clientY)
                const onUp = () => {
                    window.removeEventListener('mousemove', onMove)
                    window.removeEventListener('mouseup', onUp)
                }
                window.addEventListener('mousemove', onMove)
                window.addEventListener('mouseup', onUp)
            }

            destroy() {
                this.view.scrollDOM.removeEventListener('scroll', this.onScroll)
                this.dom.removeEventListener('mousedown', this.onMouseDown)
                this.dom.remove()
            }
        }
    ),
    EditorView.theme({
        '.cm-scroller': { marginRight: `${RULER_WIDTH}px` },
        '.cm-scroller::-webkit-scrollbar': { width: '0px' },
        '.cm-ruler': {
            position: 'absolute',
            top: '0',
            right: '0',
            bottom: '0',
            width: `${RULER_WIDTH}px`,
            cursor: 'default',
            zIndex: '3',
        },
        '.cm-ruler-thumb': {
            position: 'absolute',
            right: '0',
            width: '2px',
            borderRadius: '9999px',
            background: 'rgba(255, 255, 255, 0.2)',
        },
        '.cm-ruler:hover .cm-ruler-thumb': { background: 'rgba(255, 255, 255, 0.4)' },
        '.cm-ruler-marks': { position: 'absolute', inset: '0 0 3px 0' },
        '.cm-ruler-mark': {
            position: 'absolute',
            left: '2px',
            width: '6px',
            height: '3px',
            borderRadius: '1px',
            cursor: 'pointer',
        },
    }),
]
