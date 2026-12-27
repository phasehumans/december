import { BUILT_IN_MARKETPLACE } from '@december/shared'
import { describe, expect, test } from 'bun:test'

import {
    BRAND_LOGOS,
    LIGHT_LOGO_FILL,
    LOGOS,
    PLUGIN_ICONS,
    logoFill,
    logoForCatalogName,
    logoForPlugin,
    logoForUrl,
    shortUrl,
} from '../src/features/connections/lib/brandLogos'

// the logos of plugins and MCPs (review I-A, L-A): catalog names, MCP hosts, and the letter
// tile for anything else

describe('logo matching', () => {
    test('every marketplace entry has its logo, the reference servers share the MCP mark', () => {
        expect(logoForCatalogName('github')).toBe('github')
        expect(logoForCatalogName('playwright')).toBe('playwright')
        expect(logoForCatalogName('puppeteer')).toBe('puppeteer')
        expect(logoForCatalogName('context7')).toBe('context7')
        expect(logoForCatalogName('brave-search')).toBe('brave')
        expect(logoForCatalogName('postgres')).toBe('postgresql')
        expect(logoForCatalogName('sqlite')).toBe('sqlite')
        expect(logoForCatalogName('slack')).toBe('slack')
        for (const name of ['fetch', 'filesystem', 'memory', 'sequential-thinking']) {
            expect(logoForCatalogName(name)).toBe('mcp')
        }
        expect(logoForCatalogName('something-else')).toBeUndefined()
        expect(logoForCatalogName('toString')).toBeUndefined()
    })

    // no plugin of the marketplace shows a bare letter (D1, S1). a new one without a logo
    // fails here: give it a logo, or an icon in PLUGIN_ICONS
    test('every marketplace plugin has a logo or an icon', () => {
        const bare = BUILT_IN_MARKETPLACE.plugins
            .map((plugin) => plugin.name)
            .filter((name) => !logoForCatalogName(name))
        expect(bare).toEqual([])
        for (const name of Object.keys(PLUGIN_ICONS)) {
            expect(logoForCatalogName(name) as string).toBe(name)
            // a plugin of that name from somewhere else keeps its letter
            expect(logoForPlugin({ name, sourceKind: 'github' })).toBeUndefined()
        }
    })

    test('only a plugin from the marketplace takes the catalog logo', () => {
        expect(logoForPlugin({ name: 'github', sourceKind: 'marketplace' })).toBe('github')
        expect(logoForPlugin({ name: 'github', sourceKind: 'github' })).toBeUndefined()
    })

    test('an MCP address on a known host gets its logo, any other keeps the letter', () => {
        expect(logoForUrl('https://mcp.linear.app/sse')).toBe('linear')
        expect(logoForUrl('https://mcp.notion.com/mcp')).toBe('notion')
        expect(logoForUrl('https://api.notion.so/mcp')).toBe('notion')
        expect(logoForUrl('https://mcp.sentry.dev/mcp')).toBe('sentry')
        expect(logoForUrl('https://sentry.io/mcp')).toBe('sentry')
        expect(logoForUrl('https://mcp.stripe.com')).toBe('stripe')
        expect(logoForUrl('https://mcp.figma.com/mcp')).toBe('figma')
        expect(logoForUrl('https://mcp.supabase.com/mcp')).toBe('supabase')
        expect(logoForUrl('https://abc.supabase.co/mcp')).toBe('supabase')
        expect(logoForUrl('https://mcp.vercel.com')).toBe('vercel')
        expect(logoForUrl('https://gitlab.com/api/v4/mcp')).toBe('gitlab')
        expect(logoForUrl('https://api.githubcopilot.com/mcp/')).toBe('github')
        expect(logoForUrl('https://mcp.slack.com/mcp')).toBe('slack')
        expect(logoForUrl('https://mcp.context7.com/mcp')).toBe('context7')
        expect(logoForUrl('https://api.search.brave.com/mcp')).toBe('brave')
        // a host that only looks like one
        expect(logoForUrl('https://notlinear.app/mcp')).toBeUndefined()
        expect(logoForUrl('https://linear.app.evil.dev/mcp')).toBeUndefined()
        expect(logoForUrl('https://api.example.com/mcp')).toBeUndefined()
        expect(logoForUrl('not a url')).toBeUndefined()
    })

    test('the grey line shows the address without https:// or a trailing slash', () => {
        expect(shortUrl('https://mcp.linear.app/sse')).toBe('mcp.linear.app/sse')
        expect(shortUrl('https://mcp.stripe.com/')).toBe('mcp.stripe.com')
        expect(shortUrl('nope')).toBe('nope')
    })
})

describe('tile colours (L-A)', () => {
    test('a dark brand colour is drawn light, a bright one keeps its colour', () => {
        expect(logoFill('#181717')).toBe(LIGHT_LOGO_FILL)
        expect(logoFill('#000000')).toBe(LIGHT_LOGO_FILL)
        expect(logoFill('#4A154B')).toBe(LIGHT_LOGO_FILL)
        expect(logoFill('#FC6D26')).toBe('#FC6D26')
        expect(logoFill('#3FCF8E')).toBe('#3FCF8E')
    })

    test('every logo has its art', () => {
        for (const art of Object.values(BRAND_LOGOS)) {
            if (art.kind === 'path') expect(art.d.length).toBeGreaterThan(10)
            if (art.kind === 'image')
                expect(art.src.startsWith('data:image/png;base64,')).toBe(true)
        }
    })

    test('a logo with dark ink is light in its file, so the dark tile shows it (L1-A)', () => {
        for (const key of ['ref', 'pinecone', 'axiom'] as const) {
            const art = LOGOS[key]
            const svg = art.kind === 'image' ? atob(art.src.split(',')[1]!) : ''
            expect(svg).toContain(`fill="${LIGHT_LOGO_FILL}"`)
            expect(svg).not.toMatch(/fill="#(1A1A1A|201D1E|000)"/i)
        }
        const aws = LOGOS.aws
        const fills = aws.kind === 'paths' ? aws.paths.map((path) => path.fill) : []
        expect(fills).toContain(LIGHT_LOGO_FILL)
        expect(fills).not.toContain('#232F3E')
    })
})
