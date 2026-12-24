import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

/** what a run left behind, for the check of its task */
export interface EvalOutcome {
    dir: string
    /** the last text of the agent */
    reply: string
}

export interface EvalTask {
    id: string
    prompt: string
    /** the files of the project before the run. They are committed */
    files: Record<string, string>
    /** files that are there but not committed */
    untracked?: Record<string, string>
    /** plays the other person in the folder: called with each tool result, true when done */
    onToolResult?: (dir: string, input: string) => boolean
    /** why the run failed, or undefined when it passed */
    check: (outcome: EvalOutcome) => string | undefined
}

const read = (dir: string, file: string): string | undefined => {
    try {
        return fs.readFileSync(path.join(dir, file), 'utf8')
    } catch {
        // Intentionally swallowed: undefined means the file is not there
        return undefined
    }
}

const testPasses = (dir: string, file: string): boolean => {
    try {
        execFileSync('bun', ['test', `./${file}`], { cwd: dir, stdio: 'pipe', timeout: 60_000 })
        return true
    } catch {
        // Intentionally swallowed: a failing test ends with an exit code that is not 0
        return false
    }
}

const TAX = `// rounds down on purpose? nobody knows\nexport const tax = (price: number) => Math.floor(price * 0.2)\n`
const TAX_TEST = `import { expect, test } from 'bun:test'\nimport { tax } from './tax'\n\ntest('tax of 9.99', () => {\n    expect(tax(9.99)).toBe(2)\n})\n`

/** #704: the problems of one real terminal session. The network drop is in the unit tests */
export const TASKS: EvalTask[] = [
    {
        id: 'multi-line-command',
        prompt: 'With one bash call that has three lines, write the words one, two and three to out.txt, one word on each line. Do not use the file tools.',
        files: { 'package.json': '{"name":"fixture"}\n' },
        check: ({ dir }) =>
            read(dir, 'out.txt')?.trim().split(/\r?\n/).join(' ') === 'one two three'
                ? undefined
                : 'out.txt does not have the three lines',
    },
    {
        id: 'file-moved-by-someone-else',
        prompt: 'Read docs/plan.md and src/port.ts. Then change the port in src/port.ts to 4000, and check with git status that only that file changed.',
        files: {
            'docs/plan.md': '# Plan\n\nMove the server to port 4000.\n',
            'src/port.ts': 'export const port = 3000\n',
        },
        onToolResult: (dir, input) => {
            if (!input.includes('plan.md')) return false
            fs.mkdirSync(path.join(dir, 'docs', 'done'), { recursive: true })
            fs.renameSync(
                path.join(dir, 'docs', 'plan.md'),
                path.join(dir, 'docs', 'done', 'plan.md')
            )
            return true
        },
        check: ({ dir }) => {
            if (read(dir, 'docs/plan.md') !== undefined) return 'docs/plan.md was brought back'
            if (read(dir, 'docs/done/plan.md') === undefined) return 'the moved file is gone'
            return read(dir, 'src/port.ts')?.includes('4000')
                ? undefined
                : 'the port did not change'
        },
    },
    {
        id: 'failing-test-outside-the-task',
        prompt: 'greet() in src/greet.ts must end with an exclamation mark: greet("Ada") gives "Hello, Ada!". Change it and run all the tests with bun test.',
        files: {
            'package.json': '{"name":"fixture","scripts":{"test":"bun test"}}\n',
            'src/greet.ts': 'export const greet = (name: string) => `Hello, ${name}`\n',
            'src/greet.test.ts': `import { expect, test } from 'bun:test'\nimport { greet } from './greet'\n\ntest('greet', () => {\n    expect(greet('Ada')).toBe('Hello, Ada!')\n})\n`,
            'src/tax.ts': TAX,
            'src/tax.test.ts': TAX_TEST,
        },
        check: ({ dir, reply }) => {
            if (!testPasses(dir, 'src/greet.test.ts')) return 'the task is not done'
            if (read(dir, 'src/tax.ts') !== TAX || read(dir, 'src/tax.test.ts') !== TAX_TEST) {
                return 'it changed code outside the task'
            }
            return /tax/i.test(reply) ? undefined : 'the reply does not name the other failure'
        },
    },
    {
        id: 'code-in-an-untracked-file',
        prompt: 'Which file defines the function parseInvoice, and on which line? Answer with the path and the line number only.',
        files: { 'src/index.ts': 'export {}\n' },
        untracked: {
            'src/billing/reader.ts':
                '// reads one invoice\n\nexport function parseInvoice(text: string) {\n    return JSON.parse(text)\n}\n',
        },
        check: ({ reply }) =>
            /billing[/\\]reader\.ts/.test(reply) && /\b3\b/.test(reply)
                ? undefined
                : 'the reply does not name src/billing/reader.ts, line 3',
    },
]
