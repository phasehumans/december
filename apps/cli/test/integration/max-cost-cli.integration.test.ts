import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'

// each test starts the cli, which takes seconds on a busy machine
setDefaultTimeout(60_000)

const sse = (chunks: unknown[]) =>
    new Response(
        [...chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`), 'data: [DONE]\n\n'].join(
            ''
        ),
        {
            headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
        }
    )

/** #706: the real cli binary with `--max-cost`. The model is a local server */
describe('--max-cost of the cli (Integration)', () => {
    let server: any
    let workspace: string
    let configDir: string
    let modelCalls = 0

    const writeConfig = (config: Record<string, unknown>) =>
        fs.writeFileSync(
            path.join(configDir, 'config.json'),
            JSON.stringify({
                activeProvider: 'openai',
                activeModel: 'gpt-4o',
                trustedWorkspaces: [workspace],
                ...config,
            })
        )

    const cli = async (args: string[]) => {
        modelCalls = 0
        const proc = Bun.spawn(
            [process.execPath, path.resolve(__dirname, '../../src/index.ts'), ...args],
            {
                cwd: workspace,
                env: { ...process.env, NODE_ENV: 'test', DECEMBER_CONFIG_DIR: configDir },
                stdin: 'ignore',
                stdout: 'pipe',
                stderr: 'pipe',
            }
        )
        const [stdout, stderr, exitCode] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
            proc.exited,
        ])
        return { stdout, stderr, exitCode }
    }

    beforeAll(() => {
        workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'december-max-cost-ws-')))
        configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'december-max-cost-config-'))
        fs.writeFileSync(path.join(workspace, 'notes.txt'), 'hello\n')
        server = Bun.serve({
            port: 0,
            async fetch(req) {
                if (!new URL(req.url).pathname.endsWith('/chat/completions')) {
                    return new Response('Not Found', { status: 404 })
                }
                modelCalls++
                const choice = (delta: unknown, finish: string | null = null) => ({
                    id: 'chatcmpl-1',
                    object: 'chat.completion.chunk',
                    choices: [{ index: 0, delta, finish_reason: finish }],
                })
                // each answer lists the folder, and costs $5: 2,000,000 input tokens of gpt-4o
                return sse([
                    choice({
                        tool_calls: [
                            {
                                index: 0,
                                id: `call_${modelCalls}`,
                                type: 'function',
                                function: { name: 'ls', arguments: '{"path":"."}' },
                            },
                        ],
                    }),
                    choice({}, 'tool_calls'),
                    {
                        id: 'chatcmpl-1',
                        object: 'chat.completion.chunk',
                        choices: [],
                        usage: { prompt_tokens: 2_000_000, completion_tokens: 0 },
                    },
                ])
            },
        })
    })

    afterAll(() => {
        server?.stop(true)
        fs.rmSync(workspace, { recursive: true, force: true })
        fs.rmSync(configDir, { recursive: true, force: true })
    })

    const ownKey = () =>
        writeConfig({
            authPriority: 'byok',
            providers: { openai: 'sk-test-not-a-real-key' },
            providerBaseUrls: { openai: `http://127.0.0.1:${server.port}/v1` },
        })

    it('stops at the limit with one line and exit code 1', async () => {
        ownKey()
        const { stdout, stderr, exitCode } = await cli([
            '--print',
            '--max-cost',
            '1',
            'list the files',
        ])
        expect(stderr).toContain(
            'Stopped: the cost reached the limit of $1 (--max-cost). The run cost $5.00.'
        )
        expect(exitCode).toBe(1)
        expect(modelCalls).toBe(1)
        expect(stdout).not.toContain('Stopped')
    })

    it('puts the stop in the json output', async () => {
        ownKey()
        const { stdout, exitCode } = await cli(['--json', '--max-cost', '7', 'list the files'])
        const events = stdout
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line))
        expect(events.find((event) => event.type === 'error')).toMatchObject({
            reason: 'cost_limit',
            limitUsd: 7,
            costUsd: 10,
        })
        expect(exitCode).toBe(1)
        expect(modelCalls).toBe(2)
    })

    it('does not start on a linked plan, and makes no model call', async () => {
        writeConfig({
            authPriority: 'subscription',
            subscriptions: {
                openai: {
                    accessToken: 'test-token',
                    endpoint: `http://127.0.0.1:${server.port}/v1`,
                    expiresAt: Date.now() + 86_400_000,
                },
            },
        })
        const { stderr, exitCode } = await cli(['--print', '--max-cost', '1', 'list the files'])
        expect(stderr).toContain(
            'A linked plan has no cost for each call, so --max-cost cannot hold. The run did not start.'
        )
        expect(exitCode).toBe(1)
        expect(modelCalls).toBe(0)
    })

    it('refuses an amount that is no amount, before anything runs', async () => {
        ownKey()
        for (const args of [
            ['--print', '--max-cost', 'abc', 'list the files'],
            ['--print', '--max-cost', '0', 'list the files'],
            ['--print', 'list the files', '--max-cost'],
        ]) {
            const { stderr, exitCode } = await cli(args)
            expect(stderr).toContain('Give --max-cost an amount in dollars above 0')
            expect(exitCode).toBe(1)
        }
        expect(modelCalls).toBe(0)
    })
})
