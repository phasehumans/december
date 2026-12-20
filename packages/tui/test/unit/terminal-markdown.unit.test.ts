import { describe, expect, it } from 'bun:test'

import {
    createStreamingMarkdownCache,
    formatMarkdownToLines,
} from '../../src/renderer/views/markdown'
import { THEME } from '../../src/theme'

describe('Terminal Markdown Formatter (Renderer)', () => {
    it('formats plain text lines with word wrapping', () => {
        const text = 'This is a simple paragraph that should wrap across lines.'
        const lines = formatMarkdownToLines(text, 25)

        expect(lines.length).toBeGreaterThan(1)
        const combined = lines
            .map((l) =>
                l
                    .map((s) => s.text)
                    .join('')
                    .trim()
            )
            .join(' ')
        expect(combined).toContain('This is a simple paragraph')
    })

    it('formats markdown headings in bold text without the # marks', () => {
        const text = '# Main Header\n## Subheader\n### Detail'
        const lines = formatMarkdownToLines(text, 40)

        expect(lines.length).toBe(3)
        expect(lines[0][0].text).toBe('Main Header')
        expect(lines[0][0].style?.bold).toBe(true)
        expect(lines[0][0].style?.fg).toBe(THEME.colors.text)
        expect(lines[1][0].text).toBe('Subheader')
        expect(lines[2][0].style?.fg).toBe(THEME.colors.muted)
    })

    it('hides horizontal rules and keeps a single blank line in their place', () => {
        const toText = (md: string) =>
            formatMarkdownToLines(md, 40).map((l) => l.map((s) => s.text).join(''))

        for (const rule of ['---', '***', '___', '- - -', '* * *', '  -----']) {
            expect(toText(`above\n\n${rule}\n\nbelow`)).toEqual(['above', '', 'below'])
        }
        expect(toText('above\n---\n\nbelow')).toEqual(['above', '', 'below'])
        expect(toText('above\n\n---\nbelow')).toEqual(['above', '', 'below'])
    })

    it('leaves table separators, short dashes, and code blocks alone', () => {
        const table = formatMarkdownToLines('| a | b |\n|---|---|\n| 1 | 2 |', 40)
        expect(table.length).toBeGreaterThan(0)

        const short = formatMarkdownToLines('--', 20)
        expect(short[0].map((s) => s.text).join('')).toBe('--')

        const code = formatMarkdownToLines('```\n---\n```', 20)
        expect(code[0].map((s) => s.text).join('')).toContain('---')
    })

    it('hides horizontal rules the same way when streamed through the cache', () => {
        const full = 'above\n\n---\n\nbelow'
        const cache = createStreamingMarkdownCache()
        let lines = formatMarkdownToLines('', 40, cache)
        for (let i = 1; i <= full.length; i++) {
            // Frames never end on a newline here: that case has a separate cache issue
            if (full[i - 1] === '\n') continue
            lines = formatMarkdownToLines(full.slice(0, i), 40, cache)
        }
        expect(lines.map((l) => l.map((s) => s.text).join(''))).toEqual(
            formatMarkdownToLines(full, 40).map((l) => l.map((s) => s.text).join(''))
        )
    })

    it('formats fenced code blocks with syntax colors and no background', () => {
        const text = '```typescript\nconst x = 42\n```'
        const lines = formatMarkdownToLines(text, 30)

        expect(lines.length).toBe(1)
        // Code blocks are indented 2 columns, with no gutter
        expect(lines[0].map((s) => s.text).join('')).toBe('  const x = 42')
        expect(lines[0].every((s) => s.style?.bg === undefined)).toBe(true)
        // C4-A: keywords are grey, not brand blue
        expect(lines[0].find((s) => s.text === 'const')?.style?.fg).toBe(THEME.colors.muted)
    })

    it('formats bullet lists with bullet glyph', () => {
        const text = '- Item 1\n- Item 2'
        const lines = formatMarkdownToLines(text, 30)

        expect(lines.length).toBe(2)
        expect(lines[0].map((s) => s.text).join('')).toContain('• Item 1')
        expect(lines[1].map((s) => s.text).join('')).toContain('• Item 2')
    })

    it('formats bold and inline code segments correctly', () => {
        const text = 'Here is **important** and `inline_code`.'
        const lines = formatMarkdownToLines(text, 50)

        const plainLine = lines[0].map((s) => s.text).join('')
        expect(plainLine).toBe('Here is important and inline_code.')

        const boldSeg = lines[0].find((s) => s.text === 'important')
        expect(boldSeg?.style?.bold).toBe(true)

        // C1-A: inline code is text color on the faint code band
        const codeSeg = lines[0].find((s) => s.text === 'inline_code')
        expect(codeSeg?.style?.fg).toBe(THEME.colors.text)
        expect(codeSeg?.style?.bg).toBe(THEME.colors.codespanBg)
    })

    it('formats markdown links and raw URLs underlined in text color (C2-A)', () => {
        const text =
            'Open URL: [https://github.com/login/device](https://github.com/login/device) or visit https://example.com directly.'
        const lines = formatMarkdownToLines(text, 120)

        const urlSeg = lines[0].find((s) => s.text.includes('https://github.com/login/device'))
        expect(urlSeg).toBeDefined()
        expect(urlSeg?.style?.underline).toBe(true)

        const rawUrlSeg = lines[0].find((s) => s.text.includes('https://example.com'))
        expect(rawUrlSeg).toBeDefined()
        expect(rawUrlSeg?.style?.underline).toBe(true)
        expect(urlSeg?.style?.fg).toBe(THEME.colors.text)
        expect(rawUrlSeg?.style?.fg).toBe(THEME.colors.text)
    })

    it('chunks very long continuous URLs cleanly so no line exceeds maxWidth', () => {
        const longUrl =
            'https://accounts.google.com/o/oauth2/v2/auth?client_id=1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com&redirect_uri=http%3A%2F%2F127.0.0.1%3A44447%2Fcallback&response_type=code&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fuserinfo.email%20https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fuserinfo.profile&code_challenge=n6EHMrPTBJkuMjy2S6p5oYVBK10NJBa-gzBnqw8HOW0&code_challenge_method=S256&state=6789ffaac26be99efc7204e54bbfcfb8'
        const maxWidth = 80
        const lines = formatMarkdownToLines(longUrl, maxWidth)

        expect(lines.length).toBeGreaterThan(3)
        for (const line of lines) {
            const lineLen = line.reduce((acc, seg) => acc + seg.text.length, 0)
            expect(lineLen).toBeLessThanOrEqual(maxWidth)
        }
    })

    it('syntax highlights keywords and strings inside fenced code blocks', () => {
        const text = '```typescript\nconst message = "hello"\nreturn 42\n```'
        const lines = formatMarkdownToLines(text, 60)

        expect(lines.length).toBe(2)
        const constSeg = lines[0].find((s) => s.text === 'const')
        expect(constSeg?.style?.fg).toBe(THEME.colors.muted)
        expect(constSeg?.style?.bold).toBeUndefined()

        const strSeg = lines[0].find((s) => s.text.includes('hello'))
        expect(strSeg).toBeDefined()

        const numSeg = lines[1].find((s) => s.text === '42')
        expect(numSeg).toBeDefined()
    })

    it('formats markdown tables into aligned border box rows', () => {
        const text = '| Col 1 | Col 2 |\n|---|---|\n| Val 1 | Val 2 |'
        const lines = formatMarkdownToLines(text, 60)

        expect(lines.length).toBeGreaterThanOrEqual(4)
        const top = lines[0].map((s) => s.text).join('')
        expect(top).toContain('┌')
        expect(top).toContain('┬')
        expect(top).toContain('┐')

        const header = lines[1].map((s) => s.text).join('')
        expect(header).toContain('Col 1')
        expect(header).toContain('Col 2')

        const bot = lines[lines.length - 1].map((s) => s.text).join('')
        expect(bot).toContain('└')
        expect(bot).toContain('┴')
        expect(bot).toContain('┘')
    })

    describe('tables wider than the screen', () => {
        const toText = (lines: ReturnType<typeof formatMarkdownToLines>) =>
            lines.map((l) => l.map((s) => s.text).join(''))
        const wideTable = [
            '| Aspect | Message Queue | Message Broker |',
            '|---|---|---|',
            '| **What it is** | A storage pattern / data structure for holding messages until consumed | A complete middleware system managing message delivery, routing, and lifecycle |',
            '| **Communication** | Usually **Point-to-Point** | Supports `pub/sub` and topics |',
        ].join('\n')

        it('keeps every row, including the right border, inside maxWidth', () => {
            for (const width of [118, 100, 60, 40]) {
                const rows = toText(formatMarkdownToLines(wideTable, width)).filter(Boolean)
                for (const row of rows) {
                    expect(row.length).toBe(width)
                    expect(['┐', '│', '┤', '┘']).toContain(row[row.length - 1])
                }
            }
        })

        it('keeps short columns whole and wraps long cells instead of cutting them', () => {
            const rows = toText(formatMarkdownToLines(wideTable, 60))
            expect(rows[1]).toContain('│ Aspect        │')
            const all = rows.join('\n')
            expect(all).not.toContain('…')
            expect(all).toContain('consumed')
            expect(all).toContain('lifecycle')
        })

        it('renders inline markdown in cells without the raw markers', () => {
            const lines = formatMarkdownToLines(wideTable, 100)
            const all = toText(lines).join('\n')
            expect(all).not.toContain('**')
            expect(all).not.toContain('`')
            const bold = lines.flat().find((s) => s.text === 'What it is')
            expect(bold?.style?.bold).toBe(true)
        })

        it('measures wide characters by terminal columns so borders line up', () => {
            const rows = toText(
                formatMarkdownToLines('| 名前 | 説明 |\n|---|---|\n| 東京 | 日本の首都です |', 80)
            ).filter(Boolean)
            const widthOf = (s: string) =>
                [...s].reduce((w, ch) => w + (/[\u3000-\u9fff]/.test(ch) ? 2 : 1), 0)
            const widths = new Set(rows.map(widthOf))
            expect(widths.size).toBe(1)
        })

        it('switches to a list when columns would get too narrow', () => {
            const rows = toText(formatMarkdownToLines(wideTable, 30))
            expect(rows.join('\n')).not.toContain('│')
            expect(rows[0]).toBe('What it is')
            expect(rows[1].startsWith('  Message Queue: ')).toBe(true)
            for (const row of rows) expect(row.length).toBeLessThanOrEqual(30)
        })
    })

    it('renders mermaid flowchart diagrams into ASCII node connections', () => {
        const text = '```mermaid\nflowchart TD\nA[Client] --> B[Server]\n```'
        const lines = formatMarkdownToLines(text, 60)

        const combined = lines.map((l) => l.map((s) => s.text).join('')).join('\n')
        expect(combined).toContain('Flowchart')
        expect(combined).toContain('[Client]')
        expect(combined).toContain('──►')
        expect(combined).toContain('[Server]')
    })

    it('renders mermaid sequence diagrams into participant messages', () => {
        const text = '```mermaid\nsequenceDiagram\nClient->>Server: ping\n```'
        const lines = formatMarkdownToLines(text, 60)

        const combined = lines.map((l) => l.map((s) => s.text).join('')).join('\n')
        expect(combined).toContain('Sequence Diagram')
        expect(combined).toContain('[Client]')
        expect(combined).toContain('[Server]')
        expect(combined).toContain(': ping')
    })

    it('safely formats incomplete and unclosed markdown tokens during live streaming without freezing', () => {
        // Unclosed opening bracket
        const lines1 = formatMarkdownToLines('Streaming [WebSockets RFC', 80)
        expect(lines1.length).toBeGreaterThan(0)
        expect(lines1[0].map((s) => s.text).join('')).toContain('Streaming [WebSockets RFC')

        // Unclosed opening bold
        const lines2 = formatMarkdownToLines('Here is **bold start without end', 80)
        expect(lines2.length).toBeGreaterThan(0)
        expect(lines2[0].map((s) => s.text).join('')).toContain('Here is **bold start without end')

        // Unclosed backtick
        const lines3 = formatMarkdownToLines('Check `ws:// protocol', 80)
        expect(lines3.length).toBeGreaterThan(0)
        expect(lines3[0].map((s) => s.text).join('')).toContain('Check `ws:// protocol')

        // Incomplete http prefix
        const lines4 = formatMarkdownToLines('Visit http://', 80)
        expect(lines4.length).toBeGreaterThan(0)
        expect(lines4[0].map((s) => s.text).join('')).toContain('Visit http://')

        // Live streaming unclosed fenced code block
        const unclosedCode = '```typescript\nconst x = 1\nconst y = 2'
        const codeLines = formatMarkdownToLines(unclosedCode, 80)
        expect(codeLines.length).toBeGreaterThanOrEqual(2)
        const combinedCode = codeLines.map((l) => l.map((s) => s.text).join('')).join('\n')
        expect(combinedCode).toContain('const x = 1')
        expect(combinedCode).toContain('const y = 2')
    })

    it('incrementally caches completed lines during streaming with identical results', () => {
        const cache = createStreamingMarkdownCache()

        // Frame 1: partial line
        const f1 = formatMarkdownToLines('Step 1: Planning', 80, cache)
        expect(f1.map((l) => l.map((s) => s.text).join('')).join('\n')).toBe('Step 1: Planning')
        expect(cache.committedRawCount).toBe(0)

        // Frame 2: line completed with newline + partial second line
        const f2 = formatMarkdownToLines('Step 1: Planning\nStep 2: Exec', 80, cache)
        expect(f2.map((l) => l.map((s) => s.text).join('')).join('\n')).toBe(
            'Step 1: Planning\nStep 2: Exec'
        )
        expect(cache.committedRawCount).toBe(1)
        expect(cache.committedOutputLines.length).toBe(1)

        // Frame 3: second line completed and code block begins
        const f3 = formatMarkdownToLines(
            'Step 1: Planning\nStep 2: Executing\n```ts\nconst val = 42\n',
            80,
            cache
        )
        const f3Combined = f3.map((l) => l.map((s) => s.text).join('')).join('\n')
        expect(f3Combined).toContain('Step 1: Planning')
        expect(f3Combined).toContain('Step 2: Executing')
        expect(f3Combined).toContain('const val = 42')

        // Verify incremental cache output matches non-cached full parse exactly
        const nonCached = formatMarkdownToLines(
            'Step 1: Planning\nStep 2: Executing\n```ts\nconst val = 42\n',
            80
        )
        expect(f3).toEqual(nonCached)
    })

    it('stabilizes inline markdown delimiter flicker during active streaming when enabled', () => {
        const cache = createStreamingMarkdownCache({ stabilizeInline: true })

        // Partial trailing bold delimiter
        const lines = formatMarkdownToLines('Here is **bold start', 80, cache)
        const text = lines[0].map((s) => s.text).join('')
        // Raw ** delimiter is suppressed from visible text to avoid 4-column snap on closure
        expect(text).toBe('Here is bold start')
        const boldSeg = lines[0].find((s) => s.text === 'bold start')
        expect(boldSeg?.style?.bold).toBe(true)
    })

    it('defaults to stabilizing inline markdown delimiter flicker when options are omitted', () => {
        const cache = createStreamingMarkdownCache()
        expect(cache.stabilizeInline).toBe(true)
        const lines = formatMarkdownToLines('Here is `streaming code', 80, cache)
        const text = lines[0].map((s) => s.text).join('')
        expect(text).toBe('Here is streaming code')
        const codeSeg = lines[0].find((s) => s.text === 'streaming code')
        expect(codeSeg?.style?.fg).toBe(THEME.colors.text)
        expect(codeSeg?.style?.bg).toBe(THEME.colors.codespanBg)
    })
})

describe('lists, headings and bold with code (M1, M2, M3)', () => {
    const rows = (md: string, width = 40) =>
        formatMarkdownToLines(md, width).map((l) =>
            l
                .map((seg) => seg.text)
                .join('')
                .trimEnd()
        )

    it('wraps a list item under its text, not at column 0 (M1)', () => {
        expect(rows('- Tech Stack: React 18, TypeScript, Vite, Tailwind CSS', 30)).toEqual([
            '• Tech Stack: React 18,',
            '  TypeScript, Vite, Tailwind',
            '  CSS',
        ])
        expect(rows('1. Request-Response only: the client asks', 30)).toEqual([
            '1. Request-Response only: the',
            '   client asks',
        ])
    })

    it('keeps nested list items indented (M2)', () => {
        expect(rows('- Key Features:\n  - Problem catalog\n    - deep\n- Next')).toEqual([
            '• Key Features:',
            '  • Problem catalog',
            '    • deep',
            '• Next',
        ])
        expect(rows('1. Old Workarounds:\n   * Short Polling\n   * Long Polling')).toEqual([
            '1. Old Workarounds:',
            '  • Short Polling',
            '  • Long Polling',
        ])
    })

    it('parses ** and `code` inside headings and bold (M3)', () => {
        const heading = formatMarkdownToLines('#### **A. Web Client (`/web`)**', 60)
        expect(heading.map((l) => l.map((seg) => seg.text).join(''))).toEqual([
            'A. Web Client (/web)',
        ])
        expect(heading[0]!.every((seg) => seg.style?.bold)).toBe(true)
        // a level-4 heading is muted, its code too, on the code band
        const headingCode = heading[0]!.find((seg) => seg.text === '/web')
        expect(headingCode?.style?.fg).toBe(THEME.colors.muted)
        expect(headingCode?.style?.bg).toBe(THEME.colors.codespanBg)

        const bullet = formatMarkdownToLines('- **`README.md`**: restored', 60)
        expect(bullet[0]!.map((seg) => seg.text).join('')).toBe('• README.md: restored')
        const code = bullet[0]!.find((seg) => seg.text === 'README.md')
        expect(code?.style?.bold).toBe(true)
        expect(code?.style?.fg).toBe(THEME.colors.text)
        expect(code?.style?.bg).toBe(THEME.colors.codespanBg)
    })
})
