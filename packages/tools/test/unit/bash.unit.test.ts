import { describe, expect, test, mock } from 'bun:test'

import { BashTool, resolveBashWaitSeconds } from '../../src/bash'
import { createMockContext } from '../mock-context'

describe('BashTool (Unit)', () => {
    test('should execute a command successfully', async () => {
        const context = createMockContext()
        context.operations.bash.exec = mock(async () => ({
            exitCode: 0,
            output: 'stdout text',
        }))

        const result = await BashTool.execute({ command: 'echo hello' }, context)
        expect(context.operations.bash.exec).toHaveBeenCalledWith(
            'echo hello',
            '/mock/cwd',
            expect.any(Object)
        )
        expect(result).toBe('stdout text')
    })

    test('should return default message when command succeeds with no output', async () => {
        const context = createMockContext()
        context.operations.bash.exec = mock(async () => ({
            exitCode: 0,
            output: '',
        }))

        const result = await BashTool.execute({ command: 'true' }, context)
        expect(result).toBe('Command executed successfully with no output.')
    })

    test('should format failed non-zero exit code command output', async () => {
        const context = createMockContext()
        context.operations.bash.exec = mock(async () => ({
            exitCode: 1,
            output: 'Error: file not found',
        }))

        const result = await BashTool.execute({ command: 'ls /nonexistent' }, context)
        expect(result).toContain('Command failed with exit code 1:')
        expect(result).toContain('Error: file not found')
    })

    test('should format background task process output correctly when exitCode is null', async () => {
        const context = createMockContext()
        context.operations.bash.exec = mock(async () => ({
            exitCode: null,
            output: 'Starting dev server...',
            taskId: 'task-12345',
        }))

        const result = await BashTool.execute({ command: 'npm run dev' }, context)
        expect(result).toContain('[Auto-Backgrounded] Task ID: task-12345')
        expect(result).toContain('Command is still running in the background')
        expect(result).toContain('Starting dev server...')
    })

    test('should invoke onStream callback when chunk data arrives', async () => {
        const context = createMockContext()
        let capturedOnData: any = null
        context.operations.bash.exec = mock(async (_cmd, _cwd, options: any) => {
            capturedOnData = options.onData
            return { exitCode: 0, output: 'done' }
        })

        await BashTool.execute({ command: 'echo streaming' }, context)
        expect(capturedOnData).toBeDefined()
        capturedOnData(Buffer.from('stream chunk'))
        expect(context.onStream).toHaveBeenCalledWith('stream chunk')
    })

    test('waits 120 seconds by default, and never passes a kill timeout', async () => {
        const context = createMockContext()
        let capturedOptions: any = null
        context.operations.bash.exec = mock(async (_cmd, _cwd, options: any) => {
            capturedOptions = options
            return { exitCode: 0, output: 'ok' }
        })

        await BashTool.execute({ command: 'echo test' }, context)
        expect(capturedOptions).toBeDefined()
        expect(capturedOptions.waitMsBeforeAsync).toBe(120_000)
        expect(capturedOptions.timeout).toBeUndefined()
    })

    test('timeout sets the wait, capped at 10 minutes', async () => {
        const waits: number[] = []
        for (const timeout of [300, 5000, 0, -4, Number.NaN]) {
            const context = createMockContext()
            context.operations.bash.exec = mock(async (_cmd, _cwd, options: any) => {
                waits.push(options.waitMsBeforeAsync)
                return { exitCode: 0, output: 'ok' }
            })
            await BashTool.execute({ command: 'bun test', timeout }, context)
        }
        expect(waits).toEqual([300_000, 600_000, 120_000, 120_000, 120_000])
        expect(resolveBashWaitSeconds('90')).toBe(120)
        expect(resolveBashWaitSeconds(0.4)).toBe(1)
    })

    test('passes the abort signal of the turn to the command', async () => {
        const context = createMockContext()
        const controller = new AbortController()
        context.signal = controller.signal
        let capturedOptions: any = null
        context.operations.bash.exec = mock(async (_cmd, _cwd, options: any) => {
            capturedOptions = options
            return { exitCode: 0, output: 'ok' }
        })

        await BashTool.execute({ command: 'sleep 5' }, context)
        expect(capturedOptions.signal).toBe(controller.signal)
    })

    test('keeps up to 2000 lines of output, start and end, and never grows it', async () => {
        const context = createMockContext()
        const lines = Array.from({ length: 5000 }, (_, i) => `row ${i + 1}`).join('\n')
        context.operations.bash.exec = mock(async () => ({ exitCode: 0, output: lines }))

        const result = (await BashTool.execute({ command: 'seq' }, context)) as string
        expect(result.startsWith('row 1\n')).toBe(true)
        expect(result.endsWith('row 5000')).toBe(true)
        expect(result).toContain('lines (')
        expect(result).toContain('truncated')
        expect(result.split('\n').length).toBeLessThanOrEqual(2002)
        expect(result.length).toBeLessThan(lines.length)

        // 600 lines is under the limit: it comes back whole
        const small = Array.from({ length: 600 }, (_, i) => `row ${i + 1}`).join('\n')
        context.operations.bash.exec = mock(async () => ({ exitCode: 0, output: small }))
        expect(await BashTool.execute({ command: 'seq' }, context)).toBe(small)
    })

    test('one huge line of output is capped', async () => {
        const context = createMockContext()
        context.operations.bash.exec = mock(async () => ({
            exitCode: 0,
            output: 'x'.repeat(2 * 1024 * 1024),
        }))
        const result = (await BashTool.execute({ command: 'cat bundle.min.js' }, context)) as string
        expect(result.length).toBeLessThan(60_000)
    })

    test('should normalize cmd alias to command via prepareArguments and execute', async () => {
        const context = createMockContext()
        context.operations.bash.exec = mock(async () => ({
            exitCode: 0,
            output: 'from cmd alias',
        }))

        const prepared = BashTool.prepareArguments?.({ cmd: 'echo alias' })
        expect(prepared).toEqual({ cmd: 'echo alias', command: 'echo alias' })

        const result = await BashTool.execute({ cmd: 'echo alias' } as any, context)
        expect(context.operations.bash.exec).toHaveBeenCalledWith(
            'echo alias',
            '/mock/cwd',
            expect.any(Object)
        )
        expect(result).toBe('from cmd alias')
    })

    test('should return clean error message when command is missing or empty', async () => {
        const context = createMockContext()
        const resultMissing = await BashTool.execute({} as any, context)
        expect(resultMissing).toBe(
            'Error: The "command" argument is required and must be a non-empty string.'
        )

        const resultEmpty = await BashTool.execute({ command: '   ' }, context)
        expect(resultEmpty).toBe(
            'Error: The "command" argument is required and must be a non-empty string.'
        )
    })

    test('run_in_background starts a task and returns at once', async () => {
        const context = createMockContext()
        context.operations.bash.exec = mock(async () => ({
            exitCode: null,
            output: '',
            taskId: 'task-7',
        }))

        const result = await BashTool.execute(
            { command: 'npm run dev', run_in_background: true },
            context
        )
        expect(context.operations.bash.exec).toHaveBeenCalledWith(
            'npm run dev',
            '/mock/cwd',
            expect.objectContaining({ runInBackground: true })
        )
        expect(result).toContain('Started in background as task-7')
    })

    test('a command moved to the background on its own keeps the auto-backgrounded note', async () => {
        const context = createMockContext()
        context.operations.bash.exec = mock(async () => ({
            exitCode: null,
            output: 'compiling',
            taskId: 'task-8',
        }))

        const result = await BashTool.execute({ command: 'npm run build' }, context)
        expect(context.operations.bash.exec).toHaveBeenCalledWith(
            'npm run build',
            '/mock/cwd',
            expect.objectContaining({ runInBackground: false })
        )
        expect(result).toContain('[Auto-Backgrounded] Task ID: task-8')
        expect(result).toContain('compiling')
    })
})
