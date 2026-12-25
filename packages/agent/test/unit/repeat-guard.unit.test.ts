import { beforeEach, describe, expect, test } from 'bun:test'

import { Agent } from '../../src/agent'
import { runAgentLoop } from '../../src/agent-loop'
import { REPEAT_NOTE_EVERY, RepeatGuard } from '../../src/utils/repeat-guard'
import { MockLLM } from '../mock-provider'

const WORKSPACE = '/workspace'
const lines = (from: number, to: number, text = 'line') =>
    Array.from({ length: to - from + 1 }, (_, i) => `${from + i}\t${text} ${from + i}`).join('\n')

describe('RepeatGuard (#678)', () => {
    let guard: RepeatGuard
    beforeEach(() => {
        guard = new RepeatGuard()
    })

    /** the input is JSON text, as the loop sends it */
    const call = (name: string, input: object, content = 'ok', isError = false) =>
        guard.after(
            { id: 'c', name, input: JSON.stringify(input) },
            { content, isError },
            WORKSPACE
        )
    /** how many of the calls got a note */
    const notes = (times: number, each: (i: number) => string | undefined) =>
        Array.from({ length: times }, (_, i) => each(i)).filter(Boolean).length

    test('one picture, looked at 40 times: a note after each 10', () => {
        const got = Array.from({ length: 40 }, () => call('view_image', { path: 'design.png' }))
        expect(got.flatMap((note, i) => (note ? [i + 1] : []))).toEqual([10, 20, 30, 40])
        expect(got[9]).toContain('view_image 10 times on design.png')
        // the same file by its absolute path
        expect(call('view_image', { path: '/workspace/design.png' })).toBeUndefined()
        expect(notes(9, () => call('view_image', { path: '/workspace/design.png' }))).toBe(1)
    })

    test('crops of one picture, each with its own name, made in between', () => {
        const inTemp = notes(10, (i) => {
            call('bash', { command: `convert design.png -crop 9x9+${i}+0 /tmp/crop-${i}.png` })
            return call('view_image', { path: `/tmp/crop-${i}.png` })
        })
        expect(inTemp).toBe(1)
        guard.reset()
        const inProject = notes(10, (i) => {
            const command = `mkdir -p crops && python3 - <<'EOF'\nim.crop((${i}, 0, 9, 9)).save(f'crops/{i}.png')\nEOF`
            call('bash', { command })
            return call('view_image', { path: `/workspace/crops/${i}.png` })
        })
        expect(inProject).toBe(1)
        guard.reset()
        const withScript = notes(10, (i) => {
            call('write_file', { path: '/tmp/crop.py', content: `${i}` })
            return call('view_image', { path: `/tmp/c.png` })
        })
        expect(withScript).toBe(1)
    })

    test('a file change starts the count again', () => {
        const changes: Array<() => unknown> = [
            () => call('edit_file', { path: 'src/a.css' }),
            () => call('write_file', { path: 'src/logo.svg', content: '' }),
            () => call('bash', { command: "sed -i 's/a/b/' src/a.css" }),
            () => call('bash', { command: `cat > src/a.css <<'EOF'\nbody {}\nEOF` }),
            () => call('bash', { command: `python3 -c "open('a.css', 'w').write('x')"` }),
            () => call('bash', { command: 'git checkout -- src/a.css' }),
            () => call('invoke_subagent', { task: 'write the page' }),
        ]
        for (const change of changes) {
            guard.reset()
            expect(notes(9, () => call('view_image', { path: '/tmp/shot.png' }))).toBe(0)
            change()
            expect(notes(9, () => call('view_image', { path: '/tmp/shot.png' }))).toBe(0)
            expect(call('view_image', { path: '/tmp/shot.png' })).toBeDefined()
        }
    })

    test('a command that changes no file does not start it again', () => {
        const all = notes(10, () => {
            call('bash', { command: 'bun test 2>/dev/null' })
            call('bash', { command: 'cat src/a.ts' })
            return call('read_file', { path: 'src/a.ts' }, lines(1, 40))
        })
        // the first read shows new lines and counts as one
        expect(all).toBe(1)
    })

    test('an edit that fails each time is a repeat too', () => {
        const failed = () =>
            call('edit_file', { path: 'src/a.ts' }, 'Error: oldText not found', true)
        expect(notes(10, failed)).toBe(1)
    })

    test('no false alarm', () => {
        // the next part of a large file, also when the parts overlap a little
        const page = (i: number) => {
            const from = i * 190 + 1
            const input = { path: 'big.ts', startLine: from, endLine: from + 199 }
            return call('read_file', input, lines(from, from + 199))
        }
        expect(notes(40, page)).toBe(0)
        // a log or a state file that something else writes
        expect(notes(40, (i) => call('read_file', { path: 'a.log' }, lines(1, 50 + i)))).toBe(0)
        expect(notes(40, (i) => call('read_file', { path: 'a' }, lines(1, 5, `${i}`)))).toBe(0)
        // a wait for a task, test runs, other tools
        expect(notes(40, () => call('manage_task', { action: 'output', taskId: 't1' }))).toBe(0)
        expect(notes(40, () => call('bash', { command: 'bun test' }))).toBe(0)
        expect(notes(40, () => call('mcp_api_get', { path: '/status' }))).toBe(0)
        // many files, one time each
        expect(notes(40, (i) => call('read_file', { path: `src/${i}.ts` }, lines(1, 9)))).toBe(0)
        expect(notes(40, (i) => call('view_image', { path: `shots/${i}.png` }))).toBe(0)
    })

    test('reading the same lines again is a repeat, wherever the read starts', () => {
        call('read_file', { path: 'a.ts' }, lines(1, 200))
        const again = (i: number) => call('read_file', { path: 'a.ts' }, lines(20 + i, 120 + i))
        expect(notes(9, again)).toBe(1)
    })
})

describe('the note in a real run', () => {
    const run = async (calls: number) => {
        const llm = new MockLLM()
        for (let i = 0; i < calls; i++) {
            const input = JSON.stringify({ path: 'design.png' })
            llm.pushResponse([
                { type: 'tool_call', toolCall: { id: `c${i}`, name: 'view_image', input } },
            ])
        }
        llm.pushResponse('the page is done')
        const agent = new Agent({
            llm,
            tools: [
                {
                    name: 'view_image',
                    description: 'look',
                    inputSchema: { type: 'object' },
                    execute: async () => 'The image design.png.',
                },
            ],
            operations: {} as any,
        })
        const events: any[] = []
        for await (const event of runAgentLoop(agent, 'build the page')) events.push(event)
        return { llm, agent, events }
    }

    test('goes to the model with the newest result, changes nothing before it, and the run goes on', async () => {
        const { llm, agent, events } = await run(REPEAT_NOTE_EVERY + 2)
        const results = agent.messages.filter((message) => message.role === 'tool')
        expect(results.flatMap((m, i) => (m.content.includes('Note from') ? [i + 1] : []))).toEqual(
            [REPEAT_NOTE_EVERY]
        )
        expect(agent.messages.at(-1)!.content).toBe('the page is done')

        // each request starts with the whole request before it, so the prompt cache holds
        const sent = llm.calls.map((each) =>
            each.messages.filter((m) => m.role !== 'system').map((m) => `${m.role} ${m.content}`)
        )
        for (let i = 1; i < sent.length; i++) {
            expect(sent[i]!.slice(0, sent[i - 1]!.length)).toEqual(sent[i - 1]!)
        }
        expect(sent[REPEAT_NOTE_EVERY]!.at(-1)).toContain('view_image 10 times')

        // the user does not see it
        expect(JSON.stringify(events.filter((e) => e.type !== 'AgentEnd'))).not.toContain(
            'Note from December'
        )
    })
})
