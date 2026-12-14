import { describe, expect, test } from 'bun:test'

import {
    readingTurn,
    steppedIndex,
    trackHeight,
} from '../src/features/chat/components/ChatScrollRuler'

// the chat ruler (review ASad69PiiDBpXN4highqE2, S1-B, made minimal in Sab6FZFxGMEBwurzRQtehV):
// which notch is active and how tall the track is

describe('readingTurn', () => {
    const tops = [0, 600, 1400, 2200]

    test('the message whose top is above 35% of the view is the one being read', () => {
        expect(readingTurn(tops, 0, 800, false)).toBe(0)
        // the line sits at 400 + 280 = 680: the second message started above it
        expect(readingTurn(tops, 400, 800, false)).toBe(1)
        expect(readingTurn(tops, 1200, 800, false)).toBe(2)
    })

    test('at the bottom the last message is active, even if its top is low in the view', () => {
        expect(readingTurn(tops, 1500, 800, true)).toBe(3)
    })

    test('no messages: the first notch', () => {
        expect(readingTurn([], 300, 800, false)).toBe(0)
    })
})

describe('steppedIndex (the landing ruler)', () => {
    test('the ends snap to the first and last notch', () => {
        expect(steppedIndex(0, 5, 17)).toBe(0)
        expect(steppedIndex(1, 5, 17)).toBe(16)
    })

    test('a small move past the half-way line keeps the notch (dead band)', () => {
        // notch 8 of 16: 8.6 is past 8.5 but not past 8.75
        expect(steppedIndex(8.6 / 16, 8, 17)).toBe(8)
        expect(steppedIndex(8.9 / 16, 8, 17)).toBe(9)
    })

    test('the first read rounds to the nearest notch', () => {
        expect(steppedIndex(0.5, -1, 17)).toBe(8)
    })
})

describe('trackHeight (M6-C)', () => {
    test('8px a notch', () => {
        // 4 messages: 4 long notches and 2 short ones between each pair
        expect(trackHeight(10)).toBe(80)
        expect(trackHeight(16)).toBe(128)
    })

    test('never under 60 or over 175', () => {
        expect(trackHeight(4)).toBe(60)
        expect(trackHeight(22)).toBe(175)
    })
})
