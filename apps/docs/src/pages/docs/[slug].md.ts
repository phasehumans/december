import { docMarkdown, docSlugs } from '../../lib/docs-markdown'

import type { APIRoute } from 'astro'

// A plain Markdown copy of each docs page, for AI tools: /docs/quickstart.md
export const getStaticPaths = () => docSlugs.map((slug) => ({ params: { slug } }))

export const GET: APIRoute = ({ params }) =>
    new Response(docMarkdown(params.slug!), {
        headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
    })
