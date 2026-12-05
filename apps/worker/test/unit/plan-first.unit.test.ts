import { readSessionRunConfig } from '@december/shared'
import { describe, it, expect } from 'bun:test'

import { withPlanFirst } from '../../src/plan-first'

describe('plan first and the session run config (#632)', () => {
    it('keeps the prompt and asks for a plan and an approval before any change', () => {
        const prompt = withPlanFirst('add a login page')
        expect(prompt.startsWith('add a login page')).toBe(true)
        expect(prompt).toContain('ask_question')
        expect(prompt).toContain('do not create, edit or delete files')
    })

    it('reads the saved config and falls back for missing or bad fields', () => {
        // a missing or bad level falls back to medium, the start level of a new session, and
        // a pull request is opened only when the user asked for one
        expect(readSessionRunConfig(null)).toEqual({
            planFirst: false,
            effort: 'medium',
            openPullRequest: false,
        })
        expect(
            readSessionRunConfig({ planFirst: true, effort: 'huge', openPullRequest: 'no' })
        ).toEqual({ planFirst: true, effort: 'medium', openPullRequest: false })
        expect(readSessionRunConfig({ openPullRequest: true }).openPullRequest).toBe(true)
        expect(readSessionRunConfig({ effort: 'max' }).effort).toBe('max')
        // the speed saved before the change reads as a level: deep is high, fast is low
        expect(readSessionRunConfig({ effort: 'deep', openPullRequest: false })).toEqual({
            planFirst: false,
            effort: 'high',
            openPullRequest: false,
        })
        expect(readSessionRunConfig({ effort: 'fast' }).effort).toBe('low')
    })
})
