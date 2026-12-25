import { describe, expect, it } from 'bun:test'

import {
    createViewImageTool,
    IMAGE_MAX_BYTES,
    sniffImageType,
    ViewImageError,
    type ViewImageHost,
} from '../../src/view_image'
import { createMockContext } from '../mock-context'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2])
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
const TEXT = new Uint8Array([104, 105])

/** a PNG that is over the size limit */
const largePng = () => {
    const bytes = new Uint8Array(IMAGE_MAX_BYTES + 1)
    bytes.set(PNG)
    return bytes
}

/** a host with files in memory; `converted` and `removed` list what it was asked to do */
const fakeHost = (
    files: Record<string, Uint8Array>,
    options: { convert?: boolean | 'no-tool'; readsImages?: boolean; smallCopy?: Uint8Array } = {}
) => {
    const converted: string[] = []
    const removed: string[] = []
    const host: ViewImageHost = {
        description: 'Look at an image file.',
        pathDescription: 'The path of the image file.',
        resolvePath: (path, context) =>
            path.startsWith('/') ? path : `${context.operations.env.cwd()}/${path}`,
        readBytes: async (path) => {
            const bytes = files[path]
            if (!bytes) throw new Error('no such file')
            return bytes
        },
        toJpeg: async ({ path, out, maxSide }) => {
            converted.push(`${path} -> ${out} (${maxSide})`)
            const result = options.convert ?? true
            if (result === true) files[out] = options.smallCopy ?? JPEG
            return result
        },
        removeFile: async (path) => {
            removed.push(path)
        },
        tempName: () => '/tmp/out.jpg',
        ...(options.readsImages === undefined ? {} : { readsImages: () => options.readsImages! }),
    }
    return { host, converted, removed }
}

const ctx = createMockContext()

describe('view_image, the shared tool', () => {
    it('knows png and jpeg by their first bytes', () => {
        expect(sniffImageType(PNG)).toBe('image/png')
        expect(sniffImageType(JPEG)).toBe('image/jpeg')
        expect(sniffImageType(WEBP)).toBe(null)
        expect(sniffImageType(TEXT)).toBe(null)
    })

    it('has one name and one input for every host', () => {
        const tool = createViewImageTool(fakeHost({}).host)
        expect(tool.name).toBe('view_image')
        expect(tool.inputSchema.required).toEqual(['path'])
        expect(tool.inputSchema.properties.path.type).toBe('string')
        expect(tool.executionMode).toBe('parallel')
    })

    it('gives a png to the model as it is, from the working folder for a relative path', async () => {
        const { host, converted } = fakeHost({ '/mock/cwd/shot.png': PNG })
        const result: any = await createViewImageTool(host).execute({ path: 'shot.png' }, ctx)
        expect(result.text).toBe('The image /mock/cwd/shot.png.')
        expect(result.images).toEqual([
            { mediaType: 'image/png', data: Buffer.from(PNG).toString('base64') },
        ])
        expect(converted).toEqual([])
    })

    it('scales a file over the size limit down to a jpeg, then removes the copy', async () => {
        const { host, converted, removed } = fakeHost({ '/mock/cwd/big.png': largePng() })
        const result: any = await createViewImageTool(host).execute({ path: 'big.png' }, ctx)
        expect(result.text).toBe('The image /mock/cwd/big.png, scaled to fit 1568 pixels.')
        expect(result.images).toEqual([
            { mediaType: 'image/jpeg', data: Buffer.from(JPEG).toString('base64') },
        ])
        expect(converted).toEqual(['/mock/cwd/big.png -> /tmp/out.jpg (1568)'])
        expect(removed).toEqual(['/tmp/out.jpg'])
    })

    it('says the size and the limit when a large file cannot be scaled down', async () => {
        const noTool = fakeHost({ '/mock/cwd/big.png': largePng() }, { convert: 'no-tool' })
        const first = await createViewImageTool(noTool.host).execute({ path: 'big.png' }, ctx)
        expect(first).toContain('too large to show (3.7 MB, and the limit is 3.7 MB)')
        expect(first).toContain('no program to scale it down')
        expect(noTool.removed).toEqual([])

        const failed = fakeHost({ '/mock/cwd/big.png': largePng() }, { convert: false })
        const second = await createViewImageTool(failed.host).execute({ path: 'big.png' }, ctx)
        expect(second).toContain('could not be scaled down')
    })

    it('says so when the scaled copy is still too large', async () => {
        const { host, removed } = fakeHost(
            { '/mock/cwd/big.png': largePng() },
            { smallCopy: largePng() }
        )
        const result = await createViewImageTool(host).execute({ path: 'big.png' }, ctx)
        expect(result).toBe('Error: /mock/cwd/big.png is too large to show, even scaled down.')
        expect(removed).toEqual(['/tmp/out.jpg'])
    })

    it('turns a gif into a jpeg, and says so when no program can do it', async () => {
        const withTool = fakeHost({ '/mock/cwd/a.gif': GIF })
        const shown: any = await createViewImageTool(withTool.host).execute({ path: 'a.gif' }, ctx)
        expect(shown.images[0].mediaType).toBe('image/jpeg')

        const noTool = fakeHost({ '/mock/cwd/a.gif': GIF }, { convert: 'no-tool' })
        const result = await createViewImageTool(noTool.host).execute({ path: 'a.gif' }, ctx)
        expect(result).toContain('is not a png or jpg')
        expect(result).toContain('no program to convert it')
    })

    it('says so when the file is not a picture', async () => {
        for (const convert of [false, 'no-tool'] as const) {
            const { host } = fakeHost({ '/mock/cwd/notes.txt': TEXT }, { convert })
            const result = await createViewImageTool(host).execute({ path: 'notes.txt' }, ctx)
            expect(result).toBe(
                'Error: /mock/cwd/notes.txt is not an image this tool can show (png, jpg, gif, webp, bmp).'
            )
        }
    })

    it('says so when the file is missing or no path is given', async () => {
        const { host } = fakeHost({})
        const tool = createViewImageTool(host)
        expect(await tool.execute({ path: 'x.png' }, ctx)).toBe(
            'Error: could not read /mock/cwd/x.png. Check the path.'
        )
        expect(await tool.execute({ path: '  ' }, ctx)).toBe(
            'Error: give the path of an image file.'
        )
        expect(await tool.execute({} as any, ctx)).toBe('Error: give the path of an image file.')
    })

    it('gives the reason of the host when the host refuses a file', async () => {
        const { host } = fakeHost({})
        host.readBytes = async () => {
            throw new ViewImageError('/mock/cwd/film.png is 900.0 MB. That is too large to open.')
        }
        const result = await createViewImageTool(host).execute({ path: 'film.png' }, ctx)
        expect(result).toBe('Error: /mock/cwd/film.png is 900.0 MB. That is too large to open.')
    })

    it('gives a short message, and no picture, to a model that reads no pictures', async () => {
        const { host, converted } = fakeHost({ '/mock/cwd/shot.png': PNG }, { readsImages: false })
        let reads = 0
        const readBytes = host.readBytes
        host.readBytes = async (path) => {
            reads++
            return readBytes(path)
        }
        const result = await createViewImageTool(host).execute({ path: 'shot.png' }, ctx)
        expect(typeof result).toBe('string')
        expect(result).toContain('this model does not read pictures')
        expect(result).toContain('/mock/cwd/shot.png')
        expect(reads).toBe(0)
        expect(converted).toEqual([])
    })

    it('shows the picture when the host says the model reads pictures', async () => {
        const { host } = fakeHost({ '/mock/cwd/shot.png': PNG }, { readsImages: true })
        const result: any = await createViewImageTool(host).execute({ path: 'shot.png' }, ctx)
        expect(result.images).toHaveLength(1)
    })
})
