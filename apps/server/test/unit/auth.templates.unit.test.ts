import { describe, it, expect } from 'bun:test'

import { renderBaseEmail } from '../../src/modules/auth/templates/base.template'
import { renderOtpEmail } from '../../src/modules/auth/templates/otp.template'
import { renderMessageEmail } from '../../src/modules/email/message.template'

describe('Auth Email Templates - Unit Tests', () => {
    describe('renderBaseEmail', () => {
        it('should render base email wrapper with preview text, content and footer', () => {
            const html = renderBaseEmail({
                previewText: 'Preview text for inbox',
                content: '<p>Main email body</p>',
                supportEmail: 'support@example.com',
                webUrl: 'https://trydecember.com',
            })

            expect(html).toContain('Preview text for inbox')
            expect(html).toContain('<p>Main email body</p>')
            expect(html).toContain('mailto:support@example.com')
            expect(html).toContain('<!DOCTYPE html>')
            expect(html).toContain('prefers-color-scheme: dark')
        })
    })

    describe('renderOtpEmail', () => {
        it('should render the sign-up email correctly with html and plain text', () => {
            const { subject, html, text } = renderOtpEmail({
                otp: '849201',
                type: 'signup',
                supportEmail: 'support@december.com',
                webUrl: 'https://trydecember.com',
            })

            expect(subject).toBe('Your December verification code: 849201')
            expect(html).toContain('Verify your email')
            expect(html.replace(/<[^>]+>/g, '').split('expires in')[0]).toContain('849201')
            expect(html.match(/class="cell"/g)).toHaveLength(6)
            expect(html).toContain('10 minutes')

            expect(text).toContain('Verify your email')
            expect(text).toContain('finish creating your December account')
            expect(text).toContain('849201')
            expect(text).toContain('10 minutes')
            expect(text).toContain('support@december.com')
        })

        it('should render the password reset email', () => {
            const { subject, html, text } = renderOtpEmail({
                otp: '102938',
                type: 'password_reset',
                supportEmail: 'support@december.com',
                webUrl: 'https://trydecember.com',
            })

            expect(subject).toBe('Your December password reset code: 102938')
            expect(html).toContain('Reset your password')
            expect(html.replace(/<[^>]+>/g, '').split('expires in')[0]).toContain('102938')
            expect(html.match(/class="cell"/g)).toHaveLength(6)
            expect(html).not.toContain('Verify your email')
            expect(text).toContain('Your reset code: 102938')
            expect(text).toContain('Your password stays the same')
        })
    })
})

describe('renderMessageEmail', () => {
    it('renders the heading, button and note, and escapes user text', () => {
        const { html, text } = renderMessageEmail({
            subject: 'Invite',
            heading: 'Join <b>Acme</b>',
            body: 'Hi Alex,\n\nWe added $5.00.',
            button: { label: 'Join the team', url: 'https://example.com/invite/abc?a=1&b=2' },
            note: 'The link works for 7 days.',
            supportEmail: 'support@example.com',
        })

        expect(html).toContain('Join &lt;b&gt;Acme&lt;/b&gt;')
        expect(html).not.toContain('<b>Acme</b>')
        expect(html).toContain('href="https://example.com/invite/abc?a=1&amp;b=2"')
        expect(html).toContain('The link works for 7 days.')
        // the inbox preview skips the greeting
        expect(html.split('Hidden Preheader')[1]?.slice(0, 400)).toContain('We added $5.00.')
        expect(text).toBe(
            'Hi Alex,\n\nWe added $5.00.\n\nJoin the team: https://example.com/invite/abc?a=1&b=2\n\nThe link works for 7 days.'
        )
    })
})
