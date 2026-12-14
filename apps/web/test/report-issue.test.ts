import { describe, expect, test } from 'bun:test'

import {
    ISSUE_URL_MAX,
    REPORT_TEXT_MAX,
    cleanReportText,
    issueBody,
    issueTitle,
    issueUrl,
} from '../src/features/chat/lib/reportIssue'

const AT = new Date('2026-12-14T09:42:31.000Z')

describe('cleanReportText', () => {
    test('cuts keys and tokens', () => {
        const text = [
            'key sk-ant-api03-abcdefGHIJ_123-xyz failed',
            'openai sk-proj-AbCdEf1234567890',
            'github ghp_abcdefghij1234567890 and github_pat_11ABC_def456',
            'slack xoxb-1234-5678-abcdef',
            'aws AKIAIOSFODNN7EXAMPLE',
            'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
            'id 3f2b9c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e',
            'token Zx9yW8vU7tS6rQ5pO4nM3lK2jI1h',
        ].join('\n')
        const out = cleanReportText(text)
        for (const secret of [
            'sk-ant-',
            'sk-proj',
            'ghp_',
            'github_pat_',
            'xoxb-',
            'AKIAIOSFODNN7EXAMPLE',
            'eyJhbGciOiJIUzI1NiJ9',
            '3f2b9c1e',
            'Zx9yW8vU7tS6rQ5pO4nM3lK2jI1h',
        ]) {
            expect(out).not.toContain(secret)
        }
        expect(out).toContain('Bearer [redacted]')
        // ordinary words stay, even long ones
        expect(cleanReportText('400 invalid_request_error_without_digits_here')).toBe(
            '400 invalid_request_error_without_digits_here'
        )
    })

    test('cuts emails and absolute paths, keeps only the host of a link', () => {
        const out = cleanReportText(
            'chetan@example.com could not read /home/chetan/app/src/index.ts or /Users/c/x.ts ' +
                'or /tmp/run-1/out.log or C:\\Users\\c\\app.ts at https://api.anthropic.com/v1/messages?key=abc'
        )
        expect(out).not.toContain('chetan@example.com')
        expect(out).not.toContain('/home/')
        expect(out).not.toContain('/Users/')
        expect(out).not.toContain('/tmp/')
        expect(out).not.toContain('C:\\')
        expect(out).not.toContain('/v1/messages')
        expect(out).toContain('api.anthropic.com')
    })

    test("cuts the session's repository", () => {
        const out = cleanReportText('push to acme/rocket-app failed; rocket-app is protected', {
            repo: { owner: 'acme', name: 'rocket-app' },
        })
        expect(out).not.toContain('acme')
        expect(out).not.toContain('rocket-app')
        expect(out).toBe('push to [redacted] failed; [redacted] is protected')
    })

    test('keeps at most 1500 characters', () => {
        const out = cleanReportText('word '.repeat(1000))
        expect(out.length).toBeLessThanOrEqual(REPORT_TEXT_MAX)
        expect(out.endsWith('…')).toBe(true)
    })
})

describe('the GitHub issue', () => {
    const error = {
        code: 'BAD_REQUEST',
        provider: 'anthropic',
        providerName: 'Anthropic',
        title: 'The model provider refused the request',
        text: '400 invalid_request_error from /home/chetan/acme/web: key sk-ant-abc123def456',
    }

    test('an error card: title with the code, facts, cleaned text, no note when none', () => {
        const input = {
            error,
            reason: 'error' as const,
            note: '',
            model: 'claude-sonnet-5-5',
            at: AT,
            repo: { owner: 'acme', name: 'web' },
        }
        expect(issueTitle(input)).toBe(
            'Error: The model provider refused the request (BAD_REQUEST)'
        )
        const body = issueBody(input)
        expect(body).toContain('**What happened**\nA run stopped with an error.')
        expect(body).toContain('| Code | BAD_REQUEST |')
        expect(body).toContain('| Provider | Anthropic |')
        expect(body).toContain('| Model | claude-sonnet-5-5 |')
        expect(body).toContain('| When | 2026-12-14 09:42 UTC |')
        expect(body).toContain('**Error text**')
        expect(body).not.toContain('/home/')
        expect(body).not.toContain('sk-ant-')
        expect(body).not.toContain('**Note**')
        expect(body).toContain('_Sent from the December error card._')
        // no build version in this app: the row is left out
        expect(body).not.toContain('| Web |')
    })

    test('no error: the title is the reason or the first words of the note', () => {
        expect(issueTitle({ reason: 'stuck', at: AT })).toBe('Session report: Stuck or slow')
        expect(
            issueTitle({
                note: 'It stops after the third step every time and never comes back to me',
                at: AT,
            })
        ).toBe('Session report: It stops after the third step every time and never comes…')
        const body = issueBody({ reason: 'wrong_result', note: 'mail me at a@b.co', at: AT })
        expect(body).toContain('Wrong result.')
        expect(body).toContain('**Note**\nmail me at [redacted]')
        expect(body).toContain('_Sent from the December report dialog._')
    })

    test('the link opens the new issue page and stays under 7000 characters', () => {
        const url = issueUrl({
            error: { ...error, text: 'é'.repeat(5000) },
            note: 'ü'.repeat(4000),
            at: AT,
        })
        expect(url.startsWith('https://github.com/phasehumans/december/issues/new?title=')).toBe(
            true
        )
        expect(url.length).toBeLessThanOrEqual(ISSUE_URL_MAX)
        const params = new URL(url).searchParams
        expect(params.get('title')).toBe(
            'Error: The model provider refused the request (BAD_REQUEST)'
        )
        expect(params.get('body')).toContain('| When | 2026-12-14 09:42 UTC |')
    })
})
