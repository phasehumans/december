import { describe, expect, it } from 'bun:test'

import { nextTextBelow } from '../src/features/home/lib/promptRefs'

const base = { below: false, hasChips: true, input: 'add a button', wraps: () => false }

describe('home prompt box: where the text goes when a repository is picked', () => {
    it('stays beside the chips while it fits in one line', () => {
        expect(nextTextBelow(base)).toBe(false)
    })

    it('moves below the chips when it needs a second line', () => {
        expect(nextTextBelow({ ...base, wraps: () => true })).toBe(true)
    })

    it('stays below while the user deletes text, so that it does not jump', () => {
        expect(nextTextBelow({ ...base, below: true, input: 'add' })).toBe(true)
    })

    it('goes back beside the chips when the box is empty', () => {
        expect(nextTextBelow({ ...base, below: true, input: '' })).toBe(false)
    })

    it('does not move when there is no chip', () => {
        expect(nextTextBelow({ ...base, hasChips: false, wraps: () => true })).toBe(false)
    })
})
