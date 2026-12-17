import { buildLlmsFullTxt } from '../lib/llms'

import type { APIRoute } from 'astro'

export const GET: APIRoute = async () =>
    new Response(await buildLlmsFullTxt(), {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
