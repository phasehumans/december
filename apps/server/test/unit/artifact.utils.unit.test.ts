import { describe, expect, it } from 'bun:test'

import {
    artifactPrefix,
    contentDisposition,
    servedContentType,
} from '../../src/modules/artifact/artifact.utils'

describe('artifact utils', () => {
    it('sends pictures, PDF and text as stored, text with a charset', () => {
        expect(servedContentType('image/png')).toBe('image/png')
        expect(servedContentType('image/jpeg')).toBe('image/jpeg')
        expect(servedContentType('application/pdf')).toBe('application/pdf')
        expect(servedContentType('text/markdown')).toBe('text/markdown; charset=utf-8')
        expect(servedContentType('text/csv')).toBe('text/csv; charset=utf-8')
        expect(servedContentType('application/json')).toBe('application/json; charset=utf-8')
    })

    it('never sends HTML or SVG with a type a browser runs', () => {
        expect(servedContentType('text/html')).toBe('text/plain; charset=utf-8')
        expect(servedContentType('TEXT/HTML; charset=utf-8')).toBe('text/plain; charset=utf-8')
        expect(servedContentType('image/svg+xml')).toBe('text/plain; charset=utf-8')
        expect(servedContentType('text/xml')).toBe('text/plain; charset=utf-8')
    })

    it('sends any other type as bytes to save', () => {
        expect(servedContentType('application/xhtml+xml')).toBe('application/octet-stream')
        expect(servedContentType('application/javascript')).toBe('application/octet-stream')
        expect(servedContentType('application/octet-stream')).toBe('application/octet-stream')
    })

    it('names the file inline or as an attachment', () => {
        expect(contentDisposition({ name: 'report.md', download: false })).toBe(
            'inline; filename="report.md"'
        )
        expect(contentDisposition({ name: 'report.md', download: true })).toBe(
            'attachment; filename="report.md"'
        )
        expect(contentDisposition({ name: 'café.txt', download: true })).toBe(
            `attachment; filename="caf_.txt"; filename*=UTF-8''caf%C3%A9.txt`
        )
    })

    it('keeps every artifact under the session prefix', () => {
        expect(artifactPrefix('abc')).toBe('sessions/abc/artifacts/')
    })
})
