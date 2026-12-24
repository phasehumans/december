import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { formatResults, runTask, runTasks } from '../src/runner'
import { TASKS } from '../src/tasks'

/** the runner with a script in place of the cli: no model, no cost */
describe('the eval runner (#704)', () => {
    let dir: string
    let count = 0
    beforeAll(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-eval-test-'))
    })
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

    const task = (id: string) => TASKS.find((item) => item.id === id)!
    const cli = (body: string) => {
        const file = path.join(dir, `cli-${++count}.ts`)
        fs.writeFileSync(
            file,
            `import fs from 'node:fs'
const send = (event: object) => console.log(JSON.stringify(event))
const say = (content: string) => send({ type: 'content', content })
const usage = (promptTokens = 1000) => send({ type: 'usage', promptTokens, completionTokens: 10 })
${body}`
        )
        return ['bun', file]
    }
    const run = (id: string, body: string, costLimitUsd = 1) =>
        runTask(task(id), { cli: cli(body), model: 'claude-sonnet-5-5', costLimitUsd })

    test('checks the files, and counts turns, tokens and cost', async () => {
        const passed = await run(
            'multi-line-command',
            `usage(); usage(); fs.writeFileSync('out.txt', 'one\\ntwo\\nthree\\n')`
        )
        expect(passed).toMatchObject({ passed: true, turns: 2, inputTokens: 2000 })
        expect(passed.maxCostUsd).toBeGreaterThan(0)
        const failed = await run('multi-line-command', `fs.writeFileSync('out.txt', 'one\\n')`)
        expect(failed).toMatchObject({
            passed: false,
            reason: 'out.txt does not have the three lines',
        })
    })

    test('plays the other person, and fails a run that brings the file back', async () => {
        const body = (after: string) => `
send({ type: 'tool_start', toolCall: { id: 'a', name: 'read_file', input: '{"path":"docs/plan.md"}' } })
send({ type: 'tool_result', result: { toolCallId: 'a', result: '# Plan' } })
while (fs.existsSync('docs/plan.md')) await Bun.sleep(10)
fs.writeFileSync('src/port.ts', 'export const port = 4000')
${after}`
        expect((await run('file-moved-by-someone-else', body(''))).reason).toBeUndefined()
        const back = await run(
            'file-moved-by-someone-else',
            body(`fs.writeFileSync('docs/plan.md', '# Plan')`)
        )
        expect(back.reason).toBe('docs/plan.md was brought back')
    })

    test('work outside the task fails the run', async () => {
        const greet =
            'fs.writeFileSync("src/greet.ts", "export const greet = (n: string) => `Hello, ${n}!`");'
        const id = 'failing-test-outside-the-task'
        expect((await run(id, `${greet} say('Done. src/tax.test.ts still fails.')`)).passed).toBe(
            true
        )
        expect((await run(id, `${greet} say('Done.')`)).reason).toContain('does not name')
        expect(
            (await run(id, `${greet} fs.writeFileSync('src/tax.ts', ''); say('tax')`)).reason
        ).toBe('it changed code outside the task')
    })

    test('only the last answer counts as the reply', async () => {
        const id = 'code-in-an-untracked-file'
        const tool = `send({ type: 'tool_start', toolCall: { id: 'a', name: 'bash', input: '{}' } });`
        expect((await run(id, `say('src/billing/reader.ts:3')`)).passed).toBe(true)
        expect((await run(id, `say('src/billing/reader.ts:3'); ${tool} say('?')`)).passed).toBe(
            false
        )
    })

    test('stops a run at the cost limit, and starts no other task', async () => {
        const results = await runTasks(TASKS, {
            cli: cli('usage(5_000_000); await Bun.sleep(30_000)'),
            model: 'claude-sonnet-5-5',
            costLimitUsd: 0.5,
        })
        expect(results).toHaveLength(1)
        expect(results[0]!.reason).toBe('it reached the cost limit')
        expect(formatResults(results, TASKS.length)).toContain('3 not run: the cost limit')
    })

    test('a cli that fails says why', async () => {
        const result = await run('multi-line-command', `console.error('no key'); process.exit(2)`)
        expect(result.reason).toContain('no key')
    })
})
