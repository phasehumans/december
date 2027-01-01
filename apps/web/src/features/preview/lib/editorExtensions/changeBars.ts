import { RangeSet, StateEffect, StateField, type Extension, type Text } from '@codemirror/state'
import { GutterMarker, gutter, lineNumbers, type EditorView } from '@codemirror/view'

/** one line's change bar: added (green), changed (amber), or lines deleted above it (red) */
export type ChangeBarKind = 'added' | 'modified' | 'deleted'

/** the change bars of a file, by line number of the file as it is now */
export interface ChangeBars {
    added: number[]
    modified: number[]
    /** a deletion sits above these lines (or, past the last line, below the last one) */
    deleted: number[]
}

export const NO_CHANGE_BARS: ChangeBars = { added: [], modified: [], deleted: [] }

interface DiffLineLike {
    type: 'added' | 'deleted' | 'context' | 'hunk' | 'note'
    newLine?: number
    newStart?: number
}

/**
 * CA3: the bars of a file from its diff lines (the diff the Changes tab reads), like VS
 * Code: a block of added lines is green, a block that also deleted lines is amber, and a
 * block that only deleted lines marks the line after it.
 */
export const changeBarsOfDiff = (lines: DiffLineLike[]): ChangeBars => {
    const added: number[] = []
    const modified: number[] = []
    const deleted: number[] = []
    let blockAdded: number[] = []
    let blockDeleted = 0
    let next = 1
    const endBlock = () => {
        if (blockAdded.length > 0) {
            ;(blockDeleted > 0 ? modified : added).push(...blockAdded)
        } else if (blockDeleted > 0) {
            deleted.push(next)
        }
        blockAdded = []
        blockDeleted = 0
    }
    for (const line of lines) {
        if (line.type === 'note') continue
        if (line.type === 'hunk') {
            endBlock()
            next = line.newStart ?? next
            continue
        }
        if (line.type === 'deleted') {
            blockDeleted += 1
            continue
        }
        const number = line.newLine ?? next
        if (line.type === 'added') {
            blockAdded.push(number)
            next = number + 1
            continue
        }
        // a context line ends the block above it
        next = number
        endBlock()
        next = number + 1
    }
    endBlock()
    return { added, modified, deleted }
}

class BarMarker extends GutterMarker {
    constructor(readonly kind: ChangeBarKind) {
        super()
    }
    eq(other: BarMarker) {
        return other.kind === this.kind
    }
    toDOM() {
        const bar = document.createElement('div')
        bar.className = `cm-change-bar cm-change-${this.kind}`
        return bar
    }
}

const MARKERS: Record<ChangeBarKind, BarMarker> = {
    added: new BarMarker('added'),
    modified: new BarMarker('modified'),
    deleted: new BarMarker('deleted'),
}

/** puts a new set of bars on the editor (after a load, a save or a new diff) */
export const setChangeBars = StateEffect.define<ChangeBars>()

const barsToMarkers = (bars: ChangeBars, doc: Text): RangeSet<GutterMarker> => {
    const ranges: { pos: number; marker: BarMarker }[] = []
    const add = (number: number, kind: ChangeBarKind) => {
        if (doc.lines === 0) return
        const line = doc.line(Math.min(Math.max(number, 1), doc.lines))
        ranges.push({ pos: line.from, marker: MARKERS[kind] })
    }
    bars.added.forEach((number) => add(number, 'added'))
    bars.modified.forEach((number) => add(number, 'modified'))
    // a deletion past the last line marks the last line
    bars.deleted.forEach((number) => add(Math.min(number, doc.lines), 'deleted'))
    ranges.sort((a, b) => a.pos - b.pos)
    // one marker per line: changed or added wins over a deletion mark
    const seen = new Set<number>()
    const unique = ranges.filter((range) => {
        if (seen.has(range.pos)) return false
        seen.add(range.pos)
        return true
    })
    return RangeSet.of(unique.map((range) => range.marker.range(range.pos)))
}

/** the bars, moved along as the text is typed in */
export const changeBarsField = StateField.define<RangeSet<GutterMarker>>({
    create: () => RangeSet.empty,
    update: (value, tr) => {
        let next = value.map(tr.changes)
        for (const effect of tr.effects) {
            if (effect.is(setChangeBars)) next = barsToMarkers(effect.value, tr.state.doc)
        }
        return next
    },
})

/** the bars by line, for the ruler */
export const changeBarLines = (
    markers: RangeSet<GutterMarker>,
    doc: Text
): { line: number; kind: ChangeBarKind }[] => {
    const result: { line: number; kind: ChangeBarKind }[] = []
    const cursor = markers.iter()
    while (cursor.value) {
        const marker = cursor.value as BarMarker
        if (cursor.from <= doc.length) {
            result.push({ line: doc.lineAt(cursor.from).number, kind: marker.kind })
        }
        cursor.next()
    }
    return result
}

/** whether a line has a bar */
export const hasChangeBar = (view: EditorView, lineFrom: number): boolean => {
    let found = false
    view.state.field(changeBarsField, false)?.between(lineFrom, lineFrom, () => {
        found = true
        return false
    })
    return found
}

/**
 * CA3: the bars in a thin gutter left of the line numbers. A click on a bar, or on the
 * number beside it, asks why the line changed (W-A)
 */
export const changeBarsExtension = (onBar?: (line: number) => void): Extension => {
    const mousedown = (view: EditorView, block: { from: number }, event: Event) => {
        if ((event as MouseEvent).button !== 0 || !hasChangeBar(view, block.from)) return false
        event.preventDefault()
        onBar?.(view.state.doc.lineAt(block.from).number)
        return true
    }
    return [
        changeBarsField,
        gutter({
            class: 'cm-change-gutter',
            markers: (view) => view.state.field(changeBarsField),
            domEventHandlers: { mousedown },
        }),
        lineNumbers({ domEventHandlers: { mousedown } }),
    ]
}
