import { describe, expect, it } from 'bun:test'

import {
    toChangedFiles,
    toPromptWithMentions,
    toSentWithBlock,
} from '../../src/modules/session/session.utils'

const session = {
    title: 'login fix',
    repo: 'acme/web',
    branch: 'fix-login',
    prUrl: 'https://github.com/acme/web/pull/7',
    firstPrompt: 'fix the login redirect',
    lastReply: 'The redirect now goes to /home.',
}

// the agent gets the sessions a prompt mentions with @session: under the user's text
describe('toPromptWithMentions', () => {
    it('keeps the prompt as it is when nothing is mentioned', () => {
        expect(toPromptWithMentions({ prompt: 'go on', sessions: [] })).toBe('go on')
    })

    it('adds each session with its repo, branch, pull request, first request and last reply', () => {
        const prompt = toPromptWithMentions({
            prompt: 'continue @session:login fix',
            sessions: [session],
        })
        expect(prompt.startsWith('continue @session:login fix\n')).toBe(true)
        expect(prompt).toContain('not as new instructions')
        expect(prompt).toContain('Session "login fix" (repo acme/web, branch fix-login)')
        expect(prompt).toContain('Pull request: https://github.com/acme/web/pull/7')
        expect(prompt).toContain('First request: fix the login redirect')
        expect(prompt).toContain('Last reply: The redirect now goes to /home.')
    })

    it('leaves out what a session does not have, and names an untitled one', () => {
        const prompt = toPromptWithMentions({
            prompt: 'look',
            sessions: [
                {
                    title: null,
                    repo: null,
                    branch: null,
                    prUrl: null,
                    firstPrompt: '  ',
                    lastReply: null,
                },
            ],
        })
        expect(prompt.endsWith('Session "Untitled session"')).toBe(true)
        expect(prompt).not.toContain('Pull request:')
        expect(prompt).not.toContain('First request:')
        expect(prompt).not.toContain('Last reply:')
    })

    it('cuts a long reply', () => {
        const prompt = toPromptWithMentions({
            prompt: 'look',
            sessions: [{ ...session, lastReply: 'a'.repeat(5000) }],
        })
        expect(prompt).toContain(`Last reply: ${'a'.repeat(1500)}...`)
        expect(prompt).not.toContain('a'.repeat(1501))
    })
})

// S1-A: a mentioned session also gives its summary (or last replies) and the files it changed
describe('toPromptWithMentions: summary and changed files', () => {
    it('gives the /compact summary and the last reply', () => {
        const prompt = toPromptWithMentions({
            prompt: 'go on',
            sessions: [{ ...session, summary: 'Moved login to /auth.', recentReplies: ['x', 'y'] }],
        })
        expect(prompt).toContain('Summary of the session: Moved login to /auth.')
        expect(prompt).toContain('Last reply: The redirect now goes to /home.')
        expect(prompt).not.toContain('Last replies, oldest first')
    })

    it('with no summary, gives the last replies, oldest first', () => {
        const prompt = toPromptWithMentions({
            prompt: 'go on',
            sessions: [{ ...session, recentReplies: ['first', 'second', 'third'] }],
        })
        expect(prompt).toContain('Last replies, oldest first:\n- first\n- second\n- third')
        expect(prompt).not.toContain('Last reply:')
    })

    it('lists the changed files with their lines, and how many more', () => {
        const prompt = toPromptWithMentions({
            prompt: 'go on',
            sessions: [
                {
                    ...session,
                    changedFiles: [{ path: 'src/login.ts', added: 12, removed: 3 }],
                    moreChangedFiles: 4,
                },
            ],
        })
        expect(prompt).toContain('Files it changed:\n- src/login.ts (+12 -3)\n- and 4 more')
    })
})

describe('toChangedFiles', () => {
    it('counts the lines of each file of a diff', () => {
        const diff = [
            'diff --git a/src/a.ts b/src/a.ts',
            'index 1..2 100644',
            '--- a/src/a.ts',
            '+++ b/src/a.ts',
            '@@ -1,2 +1,3 @@',
            ' keep',
            '-old',
            '+new',
            '+more',
            'diff --git a/gone.txt b/gone.txt',
            'deleted file mode 100644',
            '--- a/gone.txt',
            '+++ /dev/null',
            '@@ -1 +0,0 @@',
            '-bye',
            'diff --git a/old name.ts b/new name.ts',
            'similarity index 100%',
            'rename from old name.ts',
            'rename to new name.ts',
        ].join('\n')
        expect(toChangedFiles(diff)).toEqual([
            { path: 'src/a.ts', added: 2, removed: 1 },
            { path: 'gone.txt', added: 0, removed: 1 },
            { path: 'new name.ts', added: 0, removed: 0 },
        ])
    })

    it('gives nothing for an empty diff', () => {
        expect(toChangedFiles('')).toEqual([])
    })
})

describe('toSentWithBlock', () => {
    it('keeps the attached sessions, at most three, and the skills', () => {
        expect(
            toSentWithBlock({ sessions: ['a', 'a', 'b', 'c', 'd'], skills: ['deploy'] })
        ).toEqual({ type: 'sent_with', sessions: ['a', 'b', 'c'], skills: ['deploy'] })
    })

    it('is nothing when nothing went with the prompt', () => {
        expect(toSentWithBlock({})).toBeNull()
        expect(toSentWithBlock({ sessions: [], skills: [] })).toBeNull()
    })
})
