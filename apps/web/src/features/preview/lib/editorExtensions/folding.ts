import { codeFolding, foldGutter, foldKeymap } from '@codemirror/language'
import { keymap } from '@codemirror/view'

import type { Extension } from '@codemirror/state'

/** the chevron of a fold arrow: open (down) or folded (right), drawn in the gutter's grey */
const foldMarker = (open: boolean) => {
    const marker = document.createElement('span')
    marker.className = open ? 'cm-fold-marker cm-fold-open' : 'cm-fold-marker cm-fold-closed'
    marker.setAttribute('aria-hidden', 'true')
    marker.innerHTML = open
        ? '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2.5 3.75 5 6.25l2.5-2.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        : '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M3.75 2.5 6.25 5l-2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    return marker
}

/** the `…` chip a folded block shows; a click unfolds it */
const foldPlaceholder = (view: unknown, onclick: (event: Event) => void) => {
    const chip = document.createElement('span')
    chip.className = 'cm-fold-chip'
    chip.textContent = '…'
    chip.title = 'Unfold'
    chip.onclick = onclick
    return chip
}

/**
 * CA1: fold arrows in the gutter (shown while the pointer is on the gutter, always on a
 * folded line), a `…` chip for a folded block, and the fold keys (⌘⌥[ / ⌘⌥], ⌃⌥[ / ⌃⌥])
 */
export const foldingExtension = (): Extension => [
    codeFolding({ placeholderDOM: foldPlaceholder }),
    foldGutter({ markerDOM: foldMarker }),
    keymap.of(foldKeymap),
]
