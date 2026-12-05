import { describe, expect, it } from 'bun:test'

import { toPromptWithMentions } from '../../src/modules/session/session.utils'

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
