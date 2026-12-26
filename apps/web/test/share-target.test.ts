import { afterEach, describe, expect, it } from 'bun:test'

import { takeHomePrefill } from '../src/features/home/prefill'
import { sharedPromptOf, takeSharedPrompt } from '../src/features/home/shareTarget'

// "Share to December" (H5): the manifest's share_target opens the installed app as
// /?share_title=...&share_text=...&share_url=...
const search = (fields: Record<string, string>) => `?${new URLSearchParams(fields)}`

describe('the prompt text of a share', () => {
    it('is null when the address has no share', () => {
        expect(sharedPromptOf('')).toBeNull()
        expect(sharedPromptOf('?from=site&text=hello')).toBeNull()
    })

    it('puts the title and the link on two lines (a page shared from Chrome on Android)', () => {
        const shared = search({
            share_title: 'Login fails on Safari · Issue #412',
            share_text: 'https://github.com/acme/shop/issues/412',
        })
        expect(sharedPromptOf(shared)).toBe(
            'Login fails on Safari · Issue #412\nhttps://github.com/acme/shop/issues/412'
        )
    })

    it('keeps a plain text as it is, with its line breaks', () => {
        const error =
            "TypeError: Cannot read properties of undefined (reading 'id')\n    at Cart.tsx:42"
        expect(sharedPromptOf(search({ share_text: `  ${error}\n` }))).toBe(error)
    })

    it('leaves out a value that another field holds already', () => {
        const link = 'https://example.com/a?b=1&c=2'
        // the same link in text and url
        expect(sharedPromptOf(search({ share_text: link, share_url: link }))).toBe(link)
        // the link is part of the text
        expect(sharedPromptOf(search({ share_text: `Look at ${link}`, share_url: link }))).toBe(
            `Look at ${link}`
        )
        // the title is the start of the text
        expect(
            sharedPromptOf(
                search({ share_title: 'Release notes', share_text: 'Release notes: v2' })
            )
        ).toBe('Release notes: v2')
        expect(sharedPromptOf(search({ share_title: 'Same', share_text: 'Same' }))).toBe('Same')
    })

    it('is empty for a share with no text', () => {
        expect(sharedPromptOf('?share_title=&share_text=%20&share_url=')).toBe('')
    })
})

describe('a share that opens the app', () => {
    const originalWindow = (globalThis as any).window
    let replacedWith: string | null = null

    const open = (href: string, isInstalled = true) => {
        replacedWith = null
        ;(globalThis as any).window = {
            location: { href },
            history: {
                state: { idx: 0 },
                replaceState: (_state: unknown, _title: string, url: string) => {
                    replacedWith = url
                },
            },
            matchMedia: (query: string) => ({
                matches: isInstalled && query === '(display-mode: standalone)',
            }),
            dispatchEvent: () => true,
        }
        takeSharedPrompt()
    }

    afterEach(() => {
        ;(globalThis as any).window = originalWindow
        takeHomePrefill()
    })

    it('hands the text to the Home prompt box and takes it out of the address', () => {
        open(
            'https://app.trydecember.com/?share_title=Docs&share_text=https%3A%2F%2Fbun.sh&ref=x#top'
        )
        expect(takeHomePrefill()).toEqual({ prompt: 'Docs\nhttps://bun.sh' })
        expect(replacedWith).toBe('/?ref=x#top')
    })

    it('cleans the address of an empty share and leaves the box as it is', () => {
        open('https://app.trydecember.com/?share_text=')
        expect(takeHomePrefill()).toBeNull()
        expect(replacedWith).toBe('/')
    })

    it('does nothing in a browser tab, on another page or with no share', () => {
        open('https://app.trydecember.com/?share_text=hello', false)
        expect(replacedWith).toBeNull()
        open('https://app.trydecember.com/sessions?share_text=hello')
        expect(replacedWith).toBeNull()
        open('https://app.trydecember.com/?from=email')
        expect(replacedWith).toBeNull()
        expect(takeHomePrefill()).toBeNull()
    })
})
