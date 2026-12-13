import { loadBlogPosts } from '../lib/blog-posts'

import type { APIRoute } from 'astro'

// RSS feed of the blog, so readers can follow new posts. Newest first (the order of loadBlogPosts), built at build time.
const escapeXml = (value: string) =>
    value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;')

export const GET: APIRoute = async ({ site }) => {
    const base = (site?.toString() ?? 'https://trydecember.com/').replace(/\/$/, '')
    const posts = await loadBlogPosts()

    const items = posts.map((post) => {
        const url = `${base}/blog/${post.slug}`
        return [
            '    <item>',
            `      <title>${escapeXml(post.title.toLowerCase())}</title>`,
            // the link ends in "/" (no redirect). The guid keeps the old address: a new guid makes
            // feed readers and RSS-to-email send the post again
            `      <link>${url}/</link>`,
            `      <guid isPermaLink="true">${url}</guid>`,
            `      <pubDate>${new Date(post.timestamp).toUTCString()}</pubDate>`,
            `      <description>${escapeXml(post.desc)}</description>`,
            '    </item>',
        ].join('\n')
    })

    const lastBuildDate = posts.length > 0 ? new Date(posts[0].timestamp).toUTCString() : ''
    const xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
        '  <channel>',
        '    <title>chetan sonawane</title>',
        `    <link>${base}/me/</link>`,
        '    <description>blog posts by chetan sonawane</description>',
        '    <language>en</language>',
        `    <atom:link href="${base}/rss.xml" rel="self" type="application/rss+xml" />`,
        ...(lastBuildDate ? [`    <lastBuildDate>${lastBuildDate}</lastBuildDate>`] : []),
        ...items,
        '  </channel>',
        '</rss>',
        '',
    ].join('\n')

    return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } })
}
