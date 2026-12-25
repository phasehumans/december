import { describe, expect, test } from 'bun:test'

import { toAccountContext, withAccountContext } from '../../src/agent-context'
import { projectCommandsOf } from '../../src/repository-setup'

// what a cloud run and a signed-in terminal session both read from an account

describe('toAccountContext', () => {
    const rows = [
        { id: '1', content: 'use tabs', source: 'user' },
        { id: '2', content: 'prefers bun', source: 'agent' },
        { id: '3', content: 'off', source: 'user', enabled: false },
        { id: '4', content: 'old note', source: 'agent', enabled: false },
    ]

    test('memory on: the memories from the user and the notes of December that are on', () => {
        const context = toAccountContext({ memoryEnabled: true, rows })
        expect(context).toEqual({
            userMemories: ['use tabs'],
            memoryEnabled: true,
            memories: [{ id: '2', content: 'prefers bun' }],
        })
        const prompt = withAccountContext({ context, userRules: undefined })
        expect(prompt).toContain('- use tabs')
        expect(prompt).toContain('- [m1] prefers bun')
    })

    test('memory off: only the memories from the user', () => {
        const context = toAccountContext({ memoryEnabled: false, rows })
        expect(context.memories).toEqual([])
        const prompt = withAccountContext({ context, userRules: undefined })
        expect(prompt).toContain('- use tabs')
        expect(prompt).not.toContain('prefers bun')
    })
})

describe('projectCommandsOf', () => {
    const saved = {
        commands: ['bun install', 'bun run build'],
        testCommand: 'bun test',
        lintCommand: 'bun run lint',
        typecheckCommand: 'bun run typecheck',
        devCommand: null,
    }

    test('a cloud run shows the setup and the told commands', () => {
        expect(projectCommandsOf(saved)).toEqual({
            setup: 'bun install && bun run build',
            test: 'bun test',
            lint: 'bun run lint',
            'type check': 'bun run typecheck',
        })
    })

    test('the terminal leaves the setup commands out', () => {
        expect(projectCommandsOf(saved, { setup: false })).toEqual({
            test: 'bun test',
            lint: 'bun run lint',
            'type check': 'bun run typecheck',
        })
        expect(projectCommandsOf({ commands: ['bun install'] }, { setup: false })).toBeUndefined()
    })

    test('nothing saved gives nothing', () => {
        expect(projectCommandsOf(null)).toBeUndefined()
        expect(projectCommandsOf({ commands: [], testCommand: null })).toBeUndefined()
    })
})
