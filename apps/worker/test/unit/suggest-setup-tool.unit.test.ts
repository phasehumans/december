import { SETUP_SUGGESTED_RESULT } from '@december/shared/repository-setup'
import { describe, expect, it } from 'bun:test'

import { createSuggestSetupTool } from '../../src/suggest-setup-tool'

const run = (tool: ReturnType<typeof createSuggestSetupTool>, input: unknown) =>
    tool.execute(input, {} as never)

describe('suggest_setup (#692)', () => {
    it('shows the commands once', async () => {
        const tool = createSuggestSetupTool({ isAnswered: async () => false })
        const input = { commands: ['bun install'], testCommand: 'bun test' }
        expect(await run(tool, input)).toBe(SETUP_SUGGESTED_RESULT)
        expect(await run(tool, input)).toContain('already suggested')
    })

    it('shows nothing after the user approved or refused', async () => {
        const tool = createSuggestSetupTool({ isAnswered: async () => true })
        expect(await run(tool, { commands: ['bun install'] })).toContain('already decided')
    })

    it('refuses what the user could not read or what is no command', async () => {
        const tool = createSuggestSetupTool({ isAnswered: async () => false })
        for (const input of [
            {},
            { commands: 'bun install' },
            { commands: [' '] },
            { commands: ['one\ntwo'] },
            { commands: ['ls \u200b'] },
            { commands: ['x'.repeat(501)] },
            { commands: Array.from({ length: 21 }, () => 'ls') },
        ]) {
            expect(await run(tool, input)).toStartWith('Error:')
        }
        expect(await run(tool, { commands: ['ls'] })).toBe(SETUP_SUGGESTED_RESULT)
    })
})
