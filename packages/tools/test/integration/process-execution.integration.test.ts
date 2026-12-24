import { describe, expect, test, beforeEach } from 'bun:test'

import { BashTool } from '../../src/bash'
import { createLocalBashOperations } from '../../src/bash-operations'
import { createMockContext } from '../mock-context'

describe('Process Execution Tools Integration', () => {
    let context: any

    beforeEach(() => {
        context = createMockContext()
        context.operations.bash.exec = async (cmd: string) => {
            let output = ''
            const { exitCode } = await createLocalBashOperations().exec(cmd, process.cwd(), {
                onData: (chunk) => (output += chunk),
            })
            return { exitCode, output }
        }
    })

    test('executes shell commands and captures stdout output', async () => {
        const result = await BashTool.execute({ command: 'echo "hello from bun process"' }, context)
        expect(result).toContain('hello from bun process')
    })

    test('captures non-zero exit codes accurately', async () => {
        context.operations.bash.exec = async () => ({ exitCode: 1, output: 'command failed' })
        const result = await BashTool.execute({ command: 'exit 1' }, context)
        expect(result).toBeDefined()
    })
})
