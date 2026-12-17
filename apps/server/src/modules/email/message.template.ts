import {
    emailButton,
    emailHeading,
    emailNote,
    emailParagraph,
    renderBaseEmail,
} from '../auth/templates/base.template'

import type { FooterLink } from '../auth/templates/base.template'

export type RenderMessageEmailOptions = {
    subject: string
    // plain text: blank lines split paragraphs, urls become links
    body: string
    heading?: string
    button?: { label: string; url: string }
    // a small grey line under the button
    note?: string
    supportEmail: string
    footerLinks?: FooterLink[]
}

const escapeHtml = (value: string) =>
    value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')

const linkify = (escaped: string) =>
    escaped.replace(
        /(https?:\/\/[^\s<]+)/g,
        (url) =>
            `<a class="text-primary" href="${url}" target="_blank" style="color: #090a0f; text-decoration: none;">${url}</a>`
    )

const toHtml = (value: string) => linkify(escapeHtml(value.trim())).replace(/\n/g, '<br />')

/** A message (credits, team invite) in the december layout. */
export const renderMessageEmail = (options: RenderMessageEmailOptions) => {
    const { subject, heading, body, button, note, supportEmail, footerLinks } = options
    const content = [
        heading ? emailHeading(escapeHtml(heading)) : '',
        ...body
            .trim()
            .split(/\n\s*\n/)
            .map((paragraph) => emailParagraph(toHtml(paragraph))),
        button ? emailButton({ label: escapeHtml(button.label), url: escapeHtml(button.url) }) : '',
        note ? emailNote(toHtml(note)) : '',
    ]
        .filter(Boolean)
        .join('\n')

    // the inbox shows this line after the subject: the first line that is not the greeting
    const lines = body.trim().split(/\n+/)
    const previewLine = lines.find((line) => !/^hi\b.{0,80},$/i.test(line.trim())) ?? subject

    const html = renderBaseEmail({
        // the layout puts this in the hidden preview line as is: escape it here
        previewText: escapeHtml(previewLine.slice(0, 120)),
        content,
        supportEmail,
        footerLinks,
    })

    const text = [
        body.trim(),
        button ? `${button.label}: ${button.url}` : '',
        note?.trim() ?? '',
        (footerLinks ?? []).map((link) => `${link.label}: ${link.url}`).join('\n'),
    ]
        .filter(Boolean)
        .join('\n\n')

    return { subject, html, text }
}
