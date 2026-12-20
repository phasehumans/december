import { describe, expect, it } from 'bun:test'

import { createViewImageTool, sniffImageType, viewImageToolFor } from '../../src/view-image-tool'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])

const ctx = {} as any

/** a sandbox of files; `commands` lists what ran */
const fakeSandbox = (files: Record<string, Uint8Array>, convertWorks = true) => {
    const commands: string[] = []
    return {
        commands,
        deps: {
            tempName: () => '/tmp/out.jpg',
            readBytes: async (path: string) => {
                const bytes = files[path]
                if (!bytes) throw new Error('no such file')
                return bytes
            },
            exec: async (command: string) => {
                commands.push(command)
                if (command.startsWith('convert')) {
                    if (!convertWorks) return { exitCode: 1, output: 'no decode delegate' }
                    files['/tmp/out.jpg'] = JPEG
                }
                return { exitCode: 0, output: '' }
            },
        },
    }
}

describe('view_image (U1-A)', () => {
    it('knows png and jpeg by their first bytes', () => {
        expect(sniffImageType(PNG)).toBe('image/png')
        expect(sniffImageType(JPEG)).toBe('image/jpeg')
        expect(sniffImageType(WEBP)).toBe(null)
    })

    it('gives a png to the model as it is, from /workspace for a relative path', async () => {
        const sandbox = fakeSandbox({ '/workspace/shot.png': PNG })
        const tool = createViewImageTool(sandbox.deps)
        const result: any = await tool.execute({ path: 'shot.png' }, ctx)
        expect(result.images).toEqual([
            { mediaType: 'image/png', data: Buffer.from(PNG).toString('base64') },
        ])
        expect(sandbox.commands).toEqual([])
    })

    it('turns another format into a jpeg in the sandbox, then removes the copy', async () => {
        const sandbox = fakeSandbox({ '/home/user/.december/attachments/4/a.webp': WEBP })
        const tool = createViewImageTool(sandbox.deps)
        const result: any = await tool.execute(
            { path: '/home/user/.december/attachments/4/a.webp' },
            ctx
        )
        expect(result.images[0].mediaType).toBe('image/jpeg')
        expect(sandbox.commands[0]).toContain(
            "convert '/home/user/.december/attachments/4/a.webp[0]'"
        )
        expect(sandbox.commands[1]).toBe("rm -f '/tmp/out.jpg'")
    })

    it('says so when the file is not an image', async () => {
        const sandbox = fakeSandbox({ '/workspace/notes.txt': new Uint8Array([104, 105]) }, false)
        const result = await createViewImageTool(sandbox.deps).execute({ path: 'notes.txt' }, ctx)
        expect(result).toContain('not an image')
    })

    it('says so when the file is missing', async () => {
        const sandbox = fakeSandbox({})
        const result = await createViewImageTool(sandbox.deps).execute({ path: 'x.png' }, ctx)
        expect(result).toContain('could not read /workspace/x.png')
    })

    it('is offered only to models that read images', () => {
        const sandbox = fakeSandbox({})
        expect(viewImageToolFor({ ...sandbox.deps, readsImages: false })).toBe(null)
        expect(viewImageToolFor({ ...sandbox.deps, readsImages: true })?.name).toBe('view_image')
    })
})
