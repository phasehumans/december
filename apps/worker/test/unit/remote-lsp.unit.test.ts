import { CodeIntelligenceTool, WriteTool } from '@december/tools'
import { describe, expect, it, mock } from 'bun:test'

import { RemotePlatformAdapter } from '../../src/remote-operations'

describe('RemotePlatformAdapter LSP & Code Intelligence (Ticket #592 - Seam 1)', () => {
    it('should find symbol definition via grep search in the sandbox', async () => {
        const adapter = new RemotePlatformAdapter('mock-vm-lsp-1')

        adapter.fs.readFile = mock(async () => 'export const authService = new AuthService()')
        adapter.bash.exec = mock(async (cmd: string) => {
            if (cmd.includes('export') && cmd.includes('authService')) {
                return {
                    exitCode: 0,
                    output: '/workspace/src/auth.service.ts:15:export const authService = new AuthService()',
                }
            }
            return { exitCode: 0, output: '' }
        }) as any

        const defs = await adapter.lsp.getDefinition!('src/index.ts', 1, 14)
        expect(Array.isArray(defs)).toBe(true)
        const defArray = defs as any[]
        expect(defArray.length).toBe(1)
        expect(defArray[0].filePath).toBe('src/auth.service.ts')
        expect(defArray[0].line).toBe(15)
        expect(defArray[0].preview).toContain('export const authService')
    })

    it('should find symbol references across files in the sandbox', async () => {
        const adapter = new RemotePlatformAdapter('mock-vm-lsp-2')

        adapter.fs.readFile = mock(async () => 'export function calculateTotal() {}')
        adapter.bash.exec = mock(async () => ({
            exitCode: 0,
            output: [
                '/workspace/src/cart.ts:10:const total = calculateTotal()',
                '/workspace/src/checkout.ts:25:const finalAmount = calculateTotal() + tax',
            ].join('\n'),
        })) as any

        const refs = await adapter.lsp.getReferences!('src/cart.ts', 1, 18)
        expect(refs.length).toBe(2)
        expect(refs[0].filePath).toBe('src/cart.ts')
        expect(refs[0].line).toBe(10)
        expect(refs[1].filePath).toBe('src/checkout.ts')
        expect(refs[1].line).toBe(25)
    })

    it('should extract document outline of symbols with kinds and line numbers', async () => {
        const adapter = new RemotePlatformAdapter('mock-vm-lsp-3')

        const sampleCode = `
export interface UserPayload {
    id: string
}

export type AuthToken = string

export class AuthService {
    login() {}
}

export async function hashPassword(pw: string) {
    return pw
}

export const defaultTimeout = 5000
`
        adapter.fs.readFile = mock(async () => sampleCode)

        const outline = await adapter.lsp.getOutline!('src/auth.ts')
        expect(outline.length).toBe(5)

        const names = outline.map((s) => s.name)
        expect(names).toContain('UserPayload')
        expect(names).toContain('AuthToken')
        expect(names).toContain('AuthService')
        expect(names).toContain('hashPassword')
        expect(names).toContain('defaultTimeout')

        const iface = outline.find((s) => s.name === 'UserPayload')
        expect(iface?.kind).toBe('interface')

        const cls = outline.find((s) => s.name === 'AuthService')
        expect(cls?.kind).toBe('class')
    })

    it('K2: has no type check of the whole project behind edit and write', async () => {
        const adapter = new RemotePlatformAdapter('mock-vm-lsp-4') as any

        // the edit tools and code_intelligence look for these two: without them no
        // `npx tsc --noEmit` runs after an edit
        expect(adapter.diagnostics).toBeUndefined()
        expect(adapter.lsp.getDiagnostics).toBeUndefined()
    })

    it('K2: the write tool saves a file with no tsc run', async () => {
        const adapter = new RemotePlatformAdapter('mock-vm-lsp-4b')
        const commands: string[] = []
        adapter.fs.exists = mock(async () => false)
        adapter.fs.writeFile = mock(async () => {})
        adapter.bash.exec = mock(async (cmd: string) => {
            commands.push(cmd)
            return { exitCode: 0, output: '' }
        }) as any

        const result = await WriteTool.execute(
            { path: 'src/new.ts', content: 'export const one: number = "1"\n' },
            { operations: adapter } as any
        )
        expect(typeof result === 'string' ? result : (result as any).text).not.toContain('Error')
        expect(adapter.fs.writeFile).toHaveBeenCalledTimes(1)
        expect(commands.filter((cmd) => cmd.includes('tsc'))).toEqual([])
    })

    it('should execute CodeIntelligenceTool without runtime exceptions against RemotePlatformAdapter', async () => {
        const adapter = new RemotePlatformAdapter('mock-vm-lsp-5')

        adapter.fs.readFile = mock(async () => 'export const apiKey = "secret"')
        adapter.bash.exec = mock(async () => ({
            exitCode: 0,
            output: '/workspace/src/keys.ts:1:export const apiKey = "secret"',
        })) as any

        const context: any = {
            operations: adapter,
        }

        const outlineRes = await CodeIntelligenceTool.execute(
            { action: 'outline', path: 'src/keys.ts' },
            context
        )
        expect(outlineRes).toContain('Document outline for src/keys.ts')
        expect(outlineRes).toContain('apiKey')

        const defRes = await CodeIntelligenceTool.execute(
            { action: 'definition', path: 'src/keys.ts', symbol: 'apiKey' },
            context
        )
        expect(defRes).toContain('Definition')

        const diagRes = await CodeIntelligenceTool.execute(
            { action: 'diagnostics', path: 'src/keys.ts' },
            context
        )
        // K2: said plainly, with no tsc run in the sandbox
        expect(diagRes).toContain('Diagnostics operations are not supported')
        expect(
            (adapter.bash.exec as any).mock.calls.filter((call: any[]) =>
                String(call[0]).includes('tsc')
            )
        ).toEqual([])
    })
})
