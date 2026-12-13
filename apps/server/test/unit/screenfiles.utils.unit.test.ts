import { describe, expect, it } from 'bun:test'

import { downloadParamsSchema } from '../../src/modules/screenfiles/screenfiles.schema'
import {
    DOWNLOADS_MAX_FILES,
    attachmentDisposition,
    desktopNameCandidates,
    isSafeDownloadName,
    parseCheckedSize,
    parseDownloadsOutput,
    parseSavedName,
    screenFileNotice,
} from '../../src/modules/screenfiles/screenfiles.utils'

const SESSION_ID = '0b9f3c55-6f1a-4f43-9d0e-0a3f8f6a1b2c'

describe('screen files utils', () => {
    it('numbers a taken name before its extension', () => {
        expect(desktopNameCandidates('report.pdf', 3)).toEqual([
            'report.pdf',
            'report-2.pdf',
            'report-3.pdf',
        ])
        expect(desktopNameCandidates('Makefile', 2)).toEqual(['Makefile', 'Makefile-2'])
        expect(desktopNameCandidates('site.tar.gz', 2)).toEqual(['site.tar.gz', 'site-2.tar.gz'])
        expect(desktopNameCandidates('a.b.c.txt', 2)).toEqual(['a.b.c.txt', 'a.b.c-2.txt'])
        expect(desktopNameCandidates('x.png')).toHaveLength(100)
    })

    it('allows only a plain file name for a download', () => {
        expect(isSafeDownloadName('report.pdf')).toBe(true)
        expect(isSafeDownloadName('new report (1).pdf')).toBe(true)
        expect(isSafeDownloadName('отчёт.pdf')).toBe(true)
        for (const name of ['', '..', '../x', 'a/b', 'a\\b', 'a..b', '.bashrc', 'a\nb', 'a\0b']) {
            expect(isSafeDownloadName(name)).toBe(false)
        }
        expect(isSafeDownloadName('a'.repeat(256))).toBe(false)
    })

    it('checks the download name in the schema', () => {
        expect(() =>
            downloadParamsSchema.parse({ id: SESSION_ID, name: '../etc/passwd' })
        ).toThrow()
        expect(downloadParamsSchema.parse({ id: SESSION_ID, name: 'a.zip' }).name).toBe('a.zip')
    })

    it('reads the Downloads list and drops what it cannot serve', () => {
        const stdout = [
            '1765000000.5\t9\tnew report.pdf',
            '1700000000\t3\told.csv',
            '1700000000\t3\tbad..name',
            'nonsense',
            '',
        ].join('\0')
        expect(parseDownloadsOutput(stdout)).toEqual([
            {
                name: 'new report.pdf',
                sizeBytes: 9,
                modifiedAt: new Date(1765000000500).toISOString(),
            },
            { name: 'old.csv', sizeBytes: 3, modifiedAt: new Date(1700000000000).toISOString() },
        ])

        const many = Array.from({ length: 150 }, (_, i) => `1700000000\t1\tf${i}.txt`).join('\0')
        expect(parseDownloadsOutput(many)).toHaveLength(DOWNLOADS_MAX_FILES)
    })

    it('reads the script markers', () => {
        expect(parseSavedName('DECEMBER_SAVED:notes-2.txt\n')).toBe('notes-2.txt')
        expect(parseSavedName('DECEMBER_NO_NAME\n')).toBeNull()
        expect(parseCheckedSize('DECEMBER_FILE:1234\n')).toBe(1234)
        expect(parseCheckedSize('DECEMBER_NOT_FILE\n')).toBeNull()
    })

    it('makes an attachment header with an ASCII fallback', () => {
        expect(attachmentDisposition('a "b".txt')).toBe(
            `attachment; filename="a _b_.txt"; filename*=UTF-8''a%20%22b%22.txt`
        )
        expect(attachmentDisposition('отчёт.pdf')).toBe(
            `attachment; filename="_____.pdf"; filename*=UTF-8''${encodeURIComponent('отчёт.pdf')}`
        )
    })

    it('words the chat row for the user and for the agent', () => {
        const notice = screenFileNotice({ name: 'a.png', path: '/home/user/Desktop/a.png' })
        expect(notice.blocks[0]?.text).toBe('You put a.png on the Desktop')
        expect(notice.content).toBe('The user put a.png on the Desktop: /home/user/Desktop/a.png')
    })
})
