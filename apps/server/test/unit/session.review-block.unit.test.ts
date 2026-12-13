import { describe, it, expect } from 'bun:test'

import { MAX_REVIEW_COMMENTS, toReviewBlock } from '../../src/modules/session/session.utils'

describe('toReviewBlock', () => {
    it('keeps a clean review as it is', () => {
        const review = {
            comments: [
                {
                    path: 'src/a.ts',
                    startLine: 4,
                    endLine: 6,
                    side: 'new',
                    quote: 'const a = 1',
                    text: 'Rename a',
                },
                { path: 'src/b.ts', text: 'Split this file' },
            ],
            note: 'Run the tests',
        }
        expect(toReviewBlock(review)).toEqual({ type: 'review', ...review })
    })

    it('refuses what is not a review', () => {
        expect(toReviewBlock(null)).toBeNull()
        expect(toReviewBlock('review')).toBeNull()
        expect(toReviewBlock({ comments: 'x' })).toBeNull()
        expect(toReviewBlock({ comments: [] })).toBeNull()
        expect(toReviewBlock({ comments: [{ path: 'a.ts', text: '   ' }] })).toBeNull()
        expect(toReviewBlock({ comments: [{ text: 'no path' }] })).toBeNull()
    })

    it('drops bad lines, sides and an end before the start', () => {
        const block = toReviewBlock({
            comments: [
                { path: 'a.ts', startLine: -1, endLine: 3, side: 'old', text: 'x' },
                { path: 'b.ts', startLine: 9, endLine: 2, side: 'left', text: 'y' },
                { path: 'c.ts', startLine: 1.5, text: 'z' },
            ],
        })
        expect(block?.comments).toEqual([
            { path: 'a.ts', text: 'x' },
            { path: 'b.ts', startLine: 9, text: 'y' },
            { path: 'c.ts', text: 'z' },
        ])
    })

    it('keeps at most 50 comments and cuts long text', () => {
        const comments = Array.from({ length: 80 }, (_, index) => ({
            path: `f${index}.ts`,
            text: 'x'.repeat(5000),
        }))
        const block = toReviewBlock({ comments, note: 'n'.repeat(9000) })
        expect(block?.comments).toHaveLength(MAX_REVIEW_COMMENTS)
        expect(block?.comments[0]?.text).toHaveLength(2000)
        expect(block?.note).toHaveLength(4000)
    })

    it('never keeps fields it does not know', () => {
        const block = toReviewBlock({
            comments: [{ path: 'a.ts', text: 'x', html: '<b>', userId: 'other' }],
            extra: true,
        })
        expect(block).toEqual({ type: 'review', comments: [{ path: 'a.ts', text: 'x' }] })
    })
})
