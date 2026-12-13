import { describe, expect, it } from 'bun:test'

import {
    GOALS,
    INTRO_STEPS,
    LAST_STEP,
    WORK_BOXES,
    WORK_VERBS,
    clampStep,
    firstStep,
    formatClock,
    goalToSend,
} from './intro'

describe('super crew intro', () => {
    it('opens on the intro the first time and on the last card after that', () => {
        expect(firstStep(false)).toBe(0)
        expect(firstStep(true)).toBe(LAST_STEP)
        expect(INTRO_STEPS[LAST_STEP]).toBe('join')
    })

    it('never moves before the first step or past the last', () => {
        expect(clampStep(-1)).toBe(0)
        expect(clampStep(2)).toBe(2)
        expect(clampStep(99)).toBe(LAST_STEP)
    })

    it('sends a goal only when the user chose one', () => {
        expect(goalToSend(false, 2)).toBeUndefined()
        expect(goalToSend(true, 0)).toBe('ci')
        expect(goalToSend(true, 2)).toBe('reviews')
        expect(goalToSend(true, 99)).toBeUndefined()
    })

    it('uses the same goal ids as the server', () => {
        expect(GOALS.map((g) => g.id)).toEqual(['ci', 'bugs', 'reviews', 'deps', 'scratch'])
    })

    it('has a verb for every step the work boxes run', () => {
        for (const box of WORK_BOXES) {
            for (const step of box.steps) expect(WORK_VERBS[step.kind]).toBeDefined()
        }
    })

    it('formats the header clock as m:ss', () => {
        expect(formatClock(0)).toBe('0:00')
        expect(formatClock(252)).toBe('4:12')
        expect(formatClock(400)).toBe('6:40')
    })
})
