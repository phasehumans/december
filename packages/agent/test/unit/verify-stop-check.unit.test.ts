import { describe, expect, test } from 'bun:test'

import {
    createUncheckedWorkStopCheck,
    isCheckCommand,
    uncheckedWork,
    uncheckedWorkMessage,
} from '../../src/utils/verify-stop-check'

import type { AgentMessage } from '@december/shared'

let seq = 0
const user = (content: string): AgentMessage => ({ role: 'user', content, id: `u${seq++}` })
const step = (
    name: string,
    input: Record<string, unknown>,
    result = 'ok',
    extra: Partial<AgentMessage> = {}
): AgentMessage[] => {
    const id = `call${seq++}`
    return [
        { role: 'assistant', content: '', toolCalls: [{ id, name, input: JSON.stringify(input) }] },
        { role: 'tool', content: result, toolCallId: id, toolName: name, ...extra },
    ]
}
const edit = (path: string, result = `Successfully edited file: ${path} (line 1)`) =>
    step('edit_file', { path, oldText: 'a', newText: 'b' }, result)
const bash = (command: string, result = 'ok') => step('bash', { command }, result)

describe('uncheckedWork (K5)', () => {
    test('code changed and nothing ran after it: the files are listed', () => {
        const messages = [user('fix the bug'), ...edit('src/a.ts'), ...edit('src/b.ts')]
        expect(uncheckedWork(messages).files).toEqual(['src/a.ts', 'src/b.ts'])
    })

    test('a check after the last edit clears the list', () => {
        for (const command of [
            'bun test test/a.test.ts',
            'npm run lint',
            'npx tsc --noEmit',
            'pytest -k user',
            'cargo check',
            'go vet ./...',
            'make',
            'pnpm build',
        ]) {
            const messages = [user('fix'), ...edit('src/a.ts'), ...bash(command)]
            expect(uncheckedWork(messages).files).toEqual([])
        }
    })

    test('a check that failed still counts as a check: the agent saw the result', () => {
        const messages = [
            user('fix'),
            ...edit('src/a.ts'),
            ...step('bash', { command: 'bun test' }, 'Command failed with exit code 1:\n1 fail', {
                isError: true,
            }),
        ]
        // the failed check ran, so the stop check has nothing to ask
        expect(uncheckedWork(messages).files).toEqual([])
    })

    test('an edit after the last check is unchecked again', () => {
        const messages = [
            user('fix'),
            ...edit('src/a.ts'),
            ...bash('bun test'),
            ...edit('src/c.ts'),
            ...bash('git status'),
        ]
        expect(uncheckedWork(messages).files).toEqual(['src/c.ts'])
    })

    test('a command that is not a check does not count', () => {
        for (const command of ['ls -la', 'git diff', 'cat src/a.ts', 'rg foo src']) {
            expect(isCheckCommand(command)).toBe(false)
        }
        const messages = [user('fix'), ...edit('src/a.ts'), ...bash('git diff')]
        expect(uncheckedWork(messages).files).toEqual(['src/a.ts'])
    })

    test('text and picture files need no check', () => {
        const messages = [
            user('update the docs'),
            ...edit('README.md'),
            ...step('write_file', { path: 'docs/guide.mdx', content: 'x' }),
            ...step('write_file', { path: 'public/logo.svg', content: '<svg/>' }),
        ]
        expect(uncheckedWork(messages).files).toEqual([])
    })

    test('an edit that failed changed nothing', () => {
        const messages = [
            user('fix'),
            ...edit('src/a.ts', "Error: oldText not found in 'src/a.ts'."),
            ...step('edit_file', { path: 'src/b.ts' }, 'Tool execution blocked: no', {
                isError: true,
            }),
        ]
        expect(uncheckedWork(messages).files).toEqual([])
    })

    test('only the current turn of the user counts', () => {
        const messages = [
            user('first task'),
            ...edit('src/old.ts'),
            { role: 'assistant', content: 'done' } as AgentMessage,
            user('now explain the router'),
            ...step('read_file', { path: 'src/router.ts' }),
        ]
        expect(uncheckedWork(messages).files).toEqual([])
    })

    test('the old input names are read too', () => {
        const messages = [
            user('fix'),
            ...step('write_file', { filePath: 'src/z.ts', content: 'x' }),
        ]
        expect(uncheckedWork(messages).files).toEqual(['src/z.ts'])
    })
})

describe('createUncheckedWorkStopCheck (K5)', () => {
    test('asks once for each message of the user, then lets the run end', async () => {
        const messages: AgentMessage[] = [user('fix the bug'), ...edit('src/a.ts')]
        const check = createUncheckedWorkStopCheck(() => messages)

        const first = await check()
        expect(first?.continue).toBe(true)
        expect(first?.message).toContain(
            'You changed 1 file and ran no check after your last edit:'
        )
        expect(first?.message).toContain('- src/a.ts')

        // the agent answers "cannot run tests here" with no tool call: no second ask, no loop
        messages.push({ role: 'user', content: first!.message })
        messages.push({ role: 'assistant', content: 'No test runner is installed.' })
        expect(await check()).toBeUndefined()
        expect(await check()).toBeUndefined()
    })

    test('asks again in the next turn of the user', async () => {
        const messages: AgentMessage[] = [user('fix the bug'), ...edit('src/a.ts')]
        const check = createUncheckedWorkStopCheck(() => messages)
        expect((await check())?.continue).toBe(true)

        messages.push(user('also change b'), ...edit('src/b.ts'))
        const second = await check()
        expect(second?.message).toContain('- src/b.ts')
        expect(second?.message).not.toContain('- src/a.ts')
    })

    test('says nothing when the agent checked its work, or changed nothing', async () => {
        const checked: AgentMessage[] = [user('fix'), ...edit('src/a.ts'), ...bash('bun test')]
        expect(await createUncheckedWorkStopCheck(() => checked)()).toBeUndefined()

        const readOnly: AgentMessage[] = [user('explain'), ...step('read_file', { path: 'a.ts' })]
        expect(await createUncheckedWorkStopCheck(() => readOnly)()).toBeUndefined()
        expect(await createUncheckedWorkStopCheck(() => [])()).toBeUndefined()
    })

    test('the nudge of the plan check is not taken for a message of the user', async () => {
        const messages: AgentMessage[] = [
            user('fix'),
            ...edit('src/a.ts'),
            { role: 'user', content: 'Continue: these plan items are still open:\n- step 2' },
        ]
        const check = createUncheckedWorkStopCheck(() => messages)
        // the edit before the plan nudge is still in this turn of the user
        expect((await check())?.message).toContain('- src/a.ts')
    })

    test('a long list of files is cut to 8 names', () => {
        const files = Array.from({ length: 12 }, (_, i) => `src/f${i}.ts`)
        const message = uncheckedWorkMessage(files)
        expect(message).toContain('You changed 12 files')
        expect(message).toContain('- and 4 more')
        expect(message.split('\n').filter((line) => line.startsWith('- src/'))).toHaveLength(8)
    })
})
