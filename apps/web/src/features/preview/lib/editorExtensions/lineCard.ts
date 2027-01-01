import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'

/** a card under a line (0: above the first line). React draws in `host` */
export interface LineCard {
    line: number
    host: HTMLElement
}

class CardWidget extends WidgetType {
    constructor(readonly host: HTMLElement) {
        super()
    }
    eq(other: CardWidget) {
        return other.host === this.host
    }
    toDOM() {
        return this.host
    }
    // the card has its own text box and buttons: the editor leaves its events alone
    ignoreEvent() {
        return true
    }
}

/** shows a card under a line, or takes it away */
export const setLineCard = StateEffect.define<LineCard | null>()

const cardField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update: (value, tr) => {
        let next = value.map(tr.changes)
        for (const effect of tr.effects) {
            if (!effect.is(setLineCard)) continue
            if (!effect.value) {
                next = Decoration.none
                continue
            }
            const { line, host } = effect.value
            const doc = tr.state.doc
            const isAbove = line < 1
            const at = doc.line(Math.min(Math.max(line, 1), doc.lines))
            next = Decoration.set(
                Decoration.widget({
                    widget: new CardWidget(host),
                    block: true,
                    side: isAbove ? -1 : 1,
                }).range(isAbove ? at.from : at.to)
            )
        }
        return next
    },
    provide: (field) => EditorView.decorations.from(field),
})

export const lineCardExtension = (): Extension => cardField
