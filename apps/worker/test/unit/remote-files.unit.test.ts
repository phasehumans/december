import { prisma } from '@december/database'
import { afterAll, afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { E2BSandboxService } from '../../src/e2b-sandbox.service'
import {
    RemotePlatformAdapter,
    resolveReadablePath,
    resolveWorkspacePath,
} from '../../src/remote-operations'
import * as runtime from '../../src/runtime'
import { SANDBOX_NOT_CONNECTED } from '../../src/sandbox-connection'

const realSessionUpdate = prisma.session.update
const realSessionFindUnique = prisma.session.findUnique

/** a sandbox with the files API of e2b in memory: one map, and a log of every call */
const fakeSandbox = (initial: Record<string, string> = {}) => {
    const store = new Map<string, string>(Object.entries(initial))
    const calls: string[] = []
    const commands: string[] = []
    return {
        store,
        calls,
        commands,
        sandbox: {
            files: {
                read: async (path: string, opts?: { user?: string }) => {
                    calls.push(`read ${path}${opts?.user ? ` (${opts.user})` : ''}`)
                    if (!store.has(path)) {
                        // the sdk answers a missing path with a NotFoundError
                        throw Object.assign(new Error(`path '${path}' does not exist`), {
                            name: 'NotFoundError',
                        })
                    }
                    return store.get(path)
                },
                write: async (path: string, content: string, opts?: { user?: string }) => {
                    calls.push(`write ${path}${opts?.user ? ` (${opts.user})` : ''}`)
                    store.set(path, content)
                    return { path }
                },
            },
            commands: {
                run: async (command: string) => {
                    commands.push(command)
                    return { exitCode: 0 }
                },
            },
        },
    }
}

describe('K6: file reads and writes go through the files API of the sandbox', () => {
    let fake: ReturnType<typeof fakeSandbox>
    let sandboxSpy: ReturnType<typeof spyOn>
    let commandSpy: ReturnType<typeof spyOn>
    let adapter: RemotePlatformAdapter

    beforeEach(() => {
        fake = fakeSandbox()
        sandboxSpy = spyOn(runtime, 'connectedSandbox').mockImplementation(async () => fake.sandbox)
        // a file step must not start a shell command: this spy fails the test when one runs
        commandSpy = spyOn(runtime, 'executeCommand').mockImplementation(async () => {
            throw new Error('a file step ran a shell command')
        })
        adapter = new RemotePlatformAdapter('vm-k6', { sessionId: 'sess-k6' })
    })

    afterEach(() => {
        sandboxSpy.mockRestore()
        commandSpy.mockRestore()
    })

    it('writes a large file with one call and reads it back the same', async () => {
        // well past the size a command line can carry (the old path failed near 96 KB)
        const line = 'export const value = "a line of a large generated file"\n'
        const content = line.repeat(Math.ceil((700 * 1024) / line.length))
        expect(content.length).toBeGreaterThan(600 * 1024)

        await adapter.fs.writeFile('src/generated/big.ts', content)
        expect(fake.calls).toEqual(['write /workspace/src/generated/big.ts (user)'])

        const back = await adapter.fs.readFile('src/generated/big.ts')
        expect(back.length).toBe(content.length)
        expect(back).toBe(content)
        expect(fake.calls).toEqual([
            'write /workspace/src/generated/big.ts (user)',
            'read /workspace/src/generated/big.ts (user)',
        ])
        expect(commandSpy).not.toHaveBeenCalled()
    })

    it('writes into a nested folder that does not exist with one call and no mkdir', async () => {
        await adapter.fs.writeFile('/workspace/a/b/c/d/e/new.txt', 'deep\n')
        // the files API makes the parent folders: one request, no shell step before it
        expect(fake.calls).toEqual(['write /workspace/a/b/c/d/e/new.txt (user)'])
        expect(fake.store.get('/workspace/a/b/c/d/e/new.txt')).toBe('deep\n')
        expect(commandSpy).not.toHaveBeenCalled()
        expect(adapter.getModifiedFiles()['a/b/c/d/e/new.txt']).toBe('deep\n')
    })

    it('keeps every character of the text: quotes, dollar signs, nul bytes, other scripts', async () => {
        const content =
            'it\'s "quoted" $HOME `id` $(rm -f x) \\n \\\\ \0 \u0001 \t\r\n' +
            'नमस्ते 你好 🙂 é́\n' +
            "EOF\n'\"'\"'\n"
        await adapter.fs.writeFile('notes/odd name (1).txt', content)
        expect(fake.store.get('/workspace/notes/odd name (1).txt')).toBe(content)
        expect(await adapter.fs.readFile('notes/odd name (1).txt')).toBe(content)
    })

    it('keeps the path rules: all paths are inside /workspace', async () => {
        await adapter.fs.writeFile('plain.txt', '1')
        await adapter.fs.writeFile('/abs/outside.txt', '2')
        await adapter.fs.writeFile('workspace/again.txt', '3')
        await adapter.fs.writeFile('/workspace/kept.txt', '4')
        expect([...fake.store.keys()]).toEqual([
            '/workspace/plain.txt',
            '/workspace/abs/outside.txt',
            '/workspace/again.txt',
            '/workspace/kept.txt',
        ])
    })

    it('normalizes relative and traversal paths without escaping /workspace', async () => {
        expect(resolveWorkspacePath('./src/app.ts')).toBe('/workspace/src/app.ts')
        expect(resolveWorkspacePath('../outside.txt')).toBe('/workspace/outside.txt')
        expect(resolveWorkspacePath('/workspace/../etc/passwd')).toBe('/workspace/etc/passwd')
        expect(resolveWorkspacePath('/workspace2/foo.txt')).toBe('/workspace/workspace2/foo.txt')

        await adapter.fs.writeFile('./src/app.ts', 'console.log(1)\n')
        expect(adapter.getModifiedFiles()['src/app.ts']).toBe('console.log(1)\n')
    })

    it('reads attached files under /home/user/.december/attachments while keeping other reads in /workspace', async () => {
        fake.store.set('/home/user/.december/attachments/1/spec.txt', 'attached')
        expect(resolveReadablePath('/home/user/.december/attachments/1/spec.txt')).toBe(
            '/home/user/.december/attachments/1/spec.txt'
        )
        expect(resolveReadablePath('/home/user/.december/attachments/../secret.txt')).toBe(
            '/workspace/home/user/.december/secret.txt'
        )
        expect(await adapter.fs.readFile('/home/user/.december/attachments/1/spec.txt')).toBe(
            'attached'
        )
    })

    it('lists and searches the attached files too, and any other folder inside /workspace', async () => {
        const commands: string[] = []
        const exec = spyOn(adapter.bash, 'exec').mockImplementation((async (command: string) => {
            commands.push(command)
            return { exitCode: 0, output: '' }
        }) as never)
        const attached = '/home/user/.december/attachments/1'
        await adapter.fs.readdir(attached)
        await adapter.search.grep(attached, 'total')
        await adapter.search.find('.', '*.ts')
        await adapter.search.grep('src', 'login')
        await adapter.search.grep('/etc', 'root')
        // a step that writes never leaves /workspace, not even for the attachments
        await adapter.fs.mkdir(attached, { recursive: true })
        exec.mockRestore()

        expect(commands).toEqual([
            `ls -1p '${attached}'`,
            `grep -rnI 'total' '${attached}'`,
            "find '/workspace' -name '*.ts'",
            "grep -rnI 'login' '/workspace/src'",
            "grep -rnI 'root' '/workspace/etc'",
            `mkdir -p '/workspace${attached}'`,
        ])
    })

    it('fails with a clear error for a file that does not exist', async () => {
        const read = adapter.fs.readFile('src/missing.ts')
        await expect(read).rejects.toThrow('Failed to read file /workspace/src/missing.ts')
        await expect(adapter.fs.readFile('src/missing.ts')).rejects.toThrow('does not exist')
    })

    it('says "No such file" for a NotFoundError that does not say it', async () => {
        fake.sandbox.files.read = async () => {
            throw Object.assign(new Error('404'), { name: 'NotFoundError' })
        }
        await expect(adapter.fs.readFile('gone.txt')).rejects.toThrow('No such file or directory')
    })

    it('fails the write, and tracks no file, when the sandbox refuses it', async () => {
        fake.sandbox.files.write = async () => {
            throw new Error('permission denied')
        }
        await expect(adapter.fs.writeFile('/workspace/locked.txt', 'x')).rejects.toThrow(
            'Failed to write file /workspace/locked.txt: permission denied'
        )
        expect(adapter.getModifiedFiles()).toEqual({})
    })

    it('fails for a sandbox with no files API', async () => {
        sandboxSpy.mockImplementation(async () => ({ commands: fake.sandbox.commands }))
        await expect(adapter.fs.readFile('a.txt')).rejects.toThrow(SANDBOX_NOT_CONNECTED)
        await expect(adapter.fs.writeFile('a.txt', 'x')).rejects.toThrow(SANDBOX_NOT_CONNECTED)
    })
})

describe('K4: a file step with no sandbox', () => {
    afterAll(() => {
        prisma.session.update = realSessionUpdate
        prisma.session.findUnique = realSessionFindUnique
        E2BSandboxService.resetMockClient()
    })

    beforeEach(() => {
        E2BSandboxService.resetMockClient()
        prisma.session.update = mock(async () => ({}) as any) as any
        prisma.session.findUnique = mock(async () => null) as any
    })

    it('throws "the sandbox is not connected" for a read and a write, and tracks nothing', async () => {
        const adapter = new RemotePlatformAdapter('vm-k4-no-sandbox', { sessionId: 'sess-k4-none' })
        await expect(adapter.fs.readFile('package.json')).rejects.toThrow(SANDBOX_NOT_CONNECTED)
        await expect(adapter.fs.writeFile('package.json', '{}')).rejects.toThrow(
            SANDBOX_NOT_CONNECTED
        )
        // before K4 the write "worked" and the file was counted as changed
        expect(adapter.getModifiedFiles()).toEqual({})
    })

    it('uses the sandbox of the service: a write lands in the provisioned sandbox', async () => {
        const fake = fakeSandbox({ '/workspace/README.md': '# hello\n' })
        E2BSandboxService.setMockClient({
            create: async () => ({ sandboxId: 'sb-k6-real-path', ...fake.sandbox }),
        })
        await E2BSandboxService.provisionSandbox({
            sessionId: 'sess-k6-real-path',
            backoffDelays: [1, 1, 1],
        })

        const adapter = new RemotePlatformAdapter('sb-k6-real-path', {
            sessionId: 'sess-k6-real-path',
        })
        expect(await adapter.fs.readFile('README.md')).toBe('# hello\n')
        await adapter.fs.writeFile('docs/new.md', 'new\n')
        expect(fake.store.get('/workspace/docs/new.md')).toBe('new\n')
        // provisioning runs its own setup commands; the two file steps ran none
        expect(fake.calls).toEqual([
            'read /workspace/README.md (user)',
            'write /workspace/docs/new.md (user)',
        ])
    })
})
