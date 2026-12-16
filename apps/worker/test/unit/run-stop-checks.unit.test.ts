import { describe, expect, it, mock } from 'bun:test'

import { chainStopChecks, createCloudBeforeStop } from '../../src/run-stop-checks'

import type { AgentMessage } from '@december/shared'

const user = (content: string): AgentMessage => ({ role: 'user', content }) as AgentMessage

const call = (id: string, name: string, input: Record<string, unknown>): AgentMessage =>
    ({
        role: 'assistant',
        content: '',
        toolCalls: [{ id, name, input: JSON.stringify(input) }],
    }) as unknown as AgentMessage

const result = (id: string, content: string): AgentMessage =>
    ({ role: 'tool', toolCallId: id, content }) as unknown as AgentMessage

const openPlan = (): AgentMessage[] => [
    call('plan-1', 'update_plan', {
        items: [
            { text: 'write the parser', status: 'completed' },
            { text: 'add the tests', status: 'pending' },
        ],
    }),
    result('plan-1', 'Plan updated'),
]

const edit = (id: string, path: string): AgentMessage[] => [
    call(id, 'edit_file', { path, old_string: 'a', new_string: 'b' }),
    result(id, 'Edited the file'),
]

const bash = (id: string, command: string): AgentMessage[] => [
    call(id, 'bash', { command }),
    result(id, 'ok'),
]

describe('K5: the stop checks of a cloud run', () => {
    it('asks for a check after code changed and nothing checked it', async () => {
        const messages = [user('fix the parser'), ...edit('e1', 'src/parser.ts')]
        const beforeStop = createCloudBeforeStop({ getMessages: () => messages })

        const first = await beforeStop()
        expect(first?.continue).toBe(true)
        expect(first?.message).toContain('ran no check after your last edit')
        expect(first?.message).toContain('src/parser.ts')
    })

    it('asks one time for one message of the user, so a run cannot loop', async () => {
        const messages = [user('fix the parser'), ...edit('e1', 'src/parser.ts')]
        const beforeStop = createCloudBeforeStop({ getMessages: () => messages })

        const first = await beforeStop()
        // the agent hears the message as a user message and answers that it cannot check
        messages.push(user(first!.message!))
        expect(await beforeStop()).toBeUndefined()
    })

    it('lets the run end when a check ran after the last edit', async () => {
        const messages = [
            user('fix the parser'),
            ...edit('e1', 'src/parser.ts'),
            ...bash('b1', 'bun test test/parser.test.ts'),
        ]
        const beforeStop = createCloudBeforeStop({ getMessages: () => messages })
        expect(await beforeStop()).toBeUndefined()
    })

    it('lets the run end when only text files changed, or nothing changed', async () => {
        const docs = [user('fix the readme'), ...edit('e1', 'README.md')]
        expect(await createCloudBeforeStop({ getMessages: () => docs })()).toBeUndefined()

        const talk = [user('what does this repo do?')]
        expect(await createCloudBeforeStop({ getMessages: () => talk })()).toBeUndefined()
    })

    it('does not count an edit that failed', async () => {
        const messages = [
            user('fix the parser'),
            call('e1', 'edit_file', { path: 'src/parser.ts' }),
            result('e1', 'Error: old_string not found'),
        ]
        expect(await createCloudBeforeStop({ getMessages: () => messages })()).toBeUndefined()
    })

    it('runs the plan check first: open plan items win over the unchecked work', async () => {
        const messages = [user('build it'), ...openPlan(), ...edit('e1', 'src/parser.ts')]
        const beforeStop = createCloudBeforeStop({ getMessages: () => messages })

        const first = await beforeStop()
        expect(first?.continue).toBe(true)
        expect(first?.message).toContain('plan items are still open')
        expect(first?.message).not.toContain('ran no check')
    })

    it("lets the agent's own check win over both", async () => {
        const messages = [user('build it'), ...openPlan(), ...edit('e1', 'src/parser.ts')]
        const own = mock(async () => ({ continue: true, message: 'own check' }))
        const beforeStop = createCloudBeforeStop({ getMessages: () => messages, own })

        expect(await beforeStop()).toEqual({ continue: true, message: 'own check' })
    })

    it('goes on to the next check when the own check has nothing to say', async () => {
        const messages = [user('fix the parser'), ...edit('e1', 'src/parser.ts')]
        for (const ownResult of [undefined, null, false, { continue: false }]) {
            const own = mock(async () => ownResult as any)
            const beforeStop = createCloudBeforeStop({ getMessages: () => messages, own })
            const first = await beforeStop()
            expect(own).toHaveBeenCalledTimes(1)
            expect(first?.message).toContain('ran no check')
        }
    })
})

describe('K1: a finished background task before the run ends', () => {
    const note =
        '<task-notification>\nBackground shell task-abc123 (bun test) exited with code 1 after 9s.\n</task-notification>'

    it('keeps the run going one time so the model reads the result', async () => {
        const messages = [user('run the tests in the background')]
        const notes = [note]
        const takeTaskNote = mock(async () => notes.shift() ?? '')
        const beforeStop = createCloudBeforeStop({ getMessages: () => messages, takeTaskNote })

        expect(await beforeStop()).toEqual({ continue: true, message: note })
        // told one time: the next end of the turn is the end of the run
        expect(await beforeStop()).toBeUndefined()
        expect(takeTaskNote).toHaveBeenCalledTimes(2)
    })

    it('comes after the plan and the unchecked work: the next turn takes the note itself', async () => {
        const messages = [user('fix the parser'), ...edit('e1', 'src/parser.ts')]
        const takeTaskNote = mock(async () => note)
        const beforeStop = createCloudBeforeStop({ getMessages: () => messages, takeTaskNote })

        const first = await beforeStop()
        expect(first?.message).toContain('ran no check')
        // the note is not taken (and lost) by a check that did not use it
        expect(takeTaskNote).not.toHaveBeenCalled()
    })

    it('lets the run end when no task ended', async () => {
        const beforeStop = createCloudBeforeStop({
            getMessages: () => [user('hello')],
            takeTaskNote: async () => '',
        })
        expect(await beforeStop()).toBeUndefined()
    })
})

describe('chainStopChecks', () => {
    it('stops at the first check that keeps the run going', async () => {
        const order: string[] = []
        const check = (name: string, keep: boolean) => async () => {
            order.push(name)
            return keep ? { continue: true, message: name } : undefined
        }
        const chained = chainStopChecks([
            check('a', false),
            undefined,
            check('b', true),
            check('c', true),
        ])
        expect(await chained()).toEqual({ continue: true, message: 'b' })
        expect(order).toEqual(['a', 'b'])
    })

    it('gives nothing when no check keeps the run going', async () => {
        expect(await chainStopChecks([async () => undefined, () => undefined])()).toBeUndefined()
        expect(await chainStopChecks([])()).toBeUndefined()
    })
})
