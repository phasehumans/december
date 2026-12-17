import { loadBlogPosts } from '../lib/blog-posts'
import { lastChanged } from '../lib/last-changed'

import type { APIRoute } from 'astro'

// Every page under src/pages, found at build time so the sitemap never misses a page.
const pageFiles = Object.keys(import.meta.glob('./**/*.{astro,mdx}'))

function routeFromFile(file: string): string {
    const route = file
        .replace(/^\.\//, '/')
        .replace(/\.(astro|mdx)$/, '')
        .replace(/\/index$/, '')
    return route === '/index' || route === '' ? '/' : route
}

// The changelog page shows CHANGELOG.md, so that file has its date
const sourceOf = (file: string) =>
    file === './docs/changelog.astro' ? '../../CHANGELOG.md' : file.replace(/^\.\//, 'src/pages/')

export const GET: APIRoute = async ({ site }) => {
    const base = (site?.toString() ?? 'https://trydecember.com/').replace(/\/$/, '')
    const postDates = new Map(
        (await loadBlogPosts()).map((post) => [
            `/blog/${post.slug}`,
            new Date(post.timestamp).toISOString().slice(0, 10),
        ])
    )
    const pages = pageFiles
        .filter((file) => !file.includes('[') && !/\/404\.astro$/.test(file))
        .map((file) => ({ route: routeFromFile(file), file }))
        .sort((a, b) =>
            a.route === '/' ? -1 : b.route === '/' ? 1 : a.route.localeCompare(b.route)
        )

    const urls = pages.map(({ route, file }) => {
        const date = lastChanged(sourceOf(file)) ?? postDates.get(route)
        const lastmod = date ? `\n    <lastmod>${date}</lastmod>` : ''
        // every page address ends in "/": the host redirects the address without it
        return `  <url>\n    <loc>${base}${route === '/' ? '/' : `${route}/`}</loc>${lastmod}\n  </url>`
    })
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`
    return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } })
}
