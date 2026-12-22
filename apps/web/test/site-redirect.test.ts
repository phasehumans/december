import { afterEach, describe, expect, it } from 'bun:test'

// the site's home page sends a signed-in visitor to the app as /?from=site (22 Dec 2026)
describe('site redirect mark', () => {
    const originalWindow = (globalThis as any).window
    let replacedWith: string | null = null

    const load = async (href: string) => {
        replacedWith = null
        ;(globalThis as any).window = {
            location: { href },
            history: {
                state: { idx: 0 },
                replaceState: (_state: unknown, _title: string, url: string) => {
                    replacedWith = url
                },
            },
        }
        // a fresh copy of the module: the mark is read once a page load
        return import(`../src/shared/utils/site-redirect?${Math.random()}`)
    }

    afterEach(() => {
        ;(globalThis as any).window = originalWindow
    })

    it('reads ?from=site on the root and takes it out of the address', async () => {
        const mod = await load('https://app.trydecember.com/?from=site&ref=x#top')
        mod.takeSiteRedirectMark()
        expect(mod.cameFromSiteRedirect()).toBe(true)
        expect(replacedWith).toBe('/?ref=x#top')
    })

    it('ignores a visit with no mark, another value or another path', async () => {
        for (const href of [
            'https://app.trydecember.com/',
            'https://app.trydecember.com/?from=email',
            'https://app.trydecember.com/settings?from=site',
        ]) {
            const mod = await load(href)
            mod.takeSiteRedirectMark()
            expect(mod.cameFromSiteRedirect()).toBe(false)
            expect(replacedWith).toBeNull()
        }
    })
})
