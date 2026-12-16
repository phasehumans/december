import { describe, it, expect, beforeEach, spyOn } from 'bun:test'

import { RemotePlatformAdapter } from '../../src/remote-operations'
import * as runtime from '../../src/runtime'

describe('RemotePlatformAdapter Unit Tests (Mock E2B)', () => {
    let adapter: RemotePlatformAdapter

    beforeEach(() => {
        adapter = new RemotePlatformAdapter('mock-vm-unit-test')
    })

    it('should track modified files in writeFile and normalize /workspace paths', async () => {
        const written: Record<string, string> = {}
        const sandboxSpy = spyOn(runtime, 'connectedSandbox').mockImplementation(async () => ({
            files: {
                read: async (path: string) => written[path],
                write: async (path: string, content: string) => {
                    written[path] = content
                },
            },
        }))

        try {
            await adapter.fs.writeFile('/workspace/index.html', '<h1>Hello World</h1>')
            await adapter.fs.writeFile('/workspace/src/App.tsx', 'export const App = () => null')
        } finally {
            sandboxSpy.mockRestore()
        }

        expect(written['/workspace/index.html']).toBe('<h1>Hello World</h1>')
        const modified = adapter.getModifiedFiles()
        expect(modified['index.html']).toBe('<h1>Hello World</h1>')
        expect(modified['src/App.tsx']).toBe('export const App = () => null')

        adapter.clearModifiedFiles()
        expect(Object.keys(adapter.getModifiedFiles()).length).toBe(0)
    })

    it('should read file content through the files API of the sandbox', async () => {
        const sandboxSpy = spyOn(runtime, 'connectedSandbox').mockImplementation(async () => ({
            files: {
                read: async () => 'File content from the files API',
                write: async () => {},
            },
        }))

        try {
            const content = await adapter.fs.readFile('/workspace/index.html')
            expect(content).toBe('File content from the files API')
        } finally {
            sandboxSpy.mockRestore()
        }
    })

    it('should throw error when reading a file that does not exist', async () => {
        const sandboxSpy = spyOn(runtime, 'connectedSandbox').mockImplementation(async () => ({
            files: {
                read: async () => {
                    throw Object.assign(new Error('path does not exist'), { name: 'NotFoundError' })
                },
                write: async () => {},
            },
        }))

        try {
            await expect(adapter.fs.readFile('/workspace/missing.txt')).rejects.toThrow(
                'Failed to read file /workspace/missing.txt'
            )
        } finally {
            sandboxSpy.mockRestore()
        }
    })

    it('should execute readdir and parse directory contents', async () => {
        spyOn(runtime, 'executeCommand').mockImplementation(
            async (_vmId: string, _cmd: string, onData?: (chunk: string) => void) => {
                const output = 'src/\nindex.html\npackage.json\n'
                if (onData) onData(output)
                return 0
            }
        )

        const entries = await adapter.fs.readdir('/workspace')
        expect(entries).toEqual(['[DIR ] src', '[FILE] index.html', '[FILE] package.json'])
    })

    it('should execute mkdir with recursive flag', async () => {
        let executedCmd = ''
        spyOn(runtime, 'executeCommand').mockImplementation(async (_vmId: string, cmd: string) => {
            executedCmd = cmd
            return 0
        })

        await adapter.fs.mkdir('/workspace/nested/dir', { recursive: true })
        expect(executedCmd).toBe("mkdir -p '/workspace/nested/dir'")
    })

    it('should check file existence via test command', async () => {
        spyOn(runtime, 'executeCommand').mockImplementation(
            async (_vmId: string, _cmd: string) => 0
        )

        const exists = await adapter.fs.exists('/workspace/index.html')
        expect(exists).toBe(true)
    })

    it('should support search find and grep operations', async () => {
        spyOn(runtime, 'executeCommand').mockImplementation(
            async (_vmId: string, cmd: string, onData?: (chunk: string) => void) => {
                if (cmd.includes('find')) {
                    if (onData) onData('/workspace/src/App.tsx\n')
                } else if (cmd.includes('grep')) {
                    if (onData) onData('/workspace/src/App.tsx:1:export const App\n')
                }
                return 0
            }
        )

        const findRes = await adapter.search.find('/workspace', '*.tsx')
        expect(findRes).toContain('/workspace/src/App.tsx')

        const grepRes = await adapter.search.grep('/workspace', 'export')
        expect(grepRes).toContain('export const App')
    })
})
