import { fileURLToPath } from 'url'
import path from 'path'
import { defineConfig } from 'astro/config'
import mdx from '@astrojs/mdx'
import tailwindcss from '@tailwindcss/vite'
import dotenv from 'dotenv'

const rootDir = fileURLToPath(new URL('../../', import.meta.url))
const envFile = process.env.NODE_ENV === 'production' ? '.env.production' : '.env'
dotenv.config({ path: path.join(rootDir, envFile) })
dotenv.config({ path: path.join(rootDir, '.env') })

const SHELL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh', 'powershell'])

const hastText = (node) =>
    node.type === 'text' ? node.value : (node.children ?? []).map(hastText).join('')

// Code in the docs is black, with the options of a command in the brand blue (decided 29 Dec 2026)
const codeTheme = {
    name: 'december-light',
    type: 'light',
    colors: { 'editor.background': '#ffffff', 'editor.foreground': '#090a0f' },
    settings: [
        { settings: { foreground: '#090a0f', background: '#ffffff' } },
        {
            scope: ['comment', 'punctuation.definition.comment'],
            settings: { foreground: '#64748b' },
        },
        { scope: ['constant.other.option'], settings: { foreground: '#87b2f4' } },
    ],
}

// Marks command lines in shell code blocks so the docs CSS can draw a `$` prompt before them.
// Blank lines and `#` comment lines get no prompt.
const shellPromptTransformer = {
    name: 'december-shell-prompt',
    line(node) {
        if (!SHELL_LANGS.has(this.options.lang)) return
        const text = hastText(node).trim()
        if (text && !text.startsWith('#')) this.addClassToHast(node, 'cmd-line')
    },
}

// Blog posts: links to other sites open in a new tab so the reader keeps the post open.
// Links to our own pages (relative or trydecember.com) stay in the same tab. Docs pages are not changed.
const blogExternalLinksNewTab = () => (tree, file) => {
    if (!String(file.path ?? '').includes('/pages/blog/')) return
    const visit = (node) => {
        if (node.type === 'element' && node.tagName === 'a') {
            const href = String(node.properties?.href ?? '')
            if (
                /^https?:\/\//.test(href) &&
                !/^https?:\/\/(www\.)?trydecember\.com(\/|$)/.test(href)
            ) {
                node.properties.target = '_blank'
                node.properties.rel = ['noopener', 'noreferrer']
            }
        }
        for (const child of node.children ?? []) visit(child)
    }
    visit(tree)
}

export default defineConfig({
    site: 'https://trydecember.com',
    output: 'static',
    // Internal links end in "/": the host sends /docs/cli to /docs/cli/ with a redirect
    // (test/links.test.ts checks it). The ClientRouter fetches the next page when its link comes on
    // screen, not on hover: a docs page is about 10 KB (13 Dec 2026). The browser skips this on a
    // slow connection or with data saver on.
    prefetch: {
        prefetchAll: true,
        defaultStrategy: 'viewport',
    },
    server: {
        port: 2000,
    },
    preview: {
        port: 2000,
    },
    redirects: {
        '/pricing': 'https://app.trydecember.com/settings/billing',
        '/settings/billing': 'https://app.trydecember.com/settings/billing',
        '/settings/usage': 'https://app.trydecember.com/settings/usage',
        '/twitter': 'https://x.com/phasehumans',
        '/x': 'https://x.com/phasehumans',
        '/linkedin': 'https://www.linkedin.com/in/phasehumans/',
        '/youtube': 'https://www.youtube.com/@phasehumans',
        '/yt': 'https://www.youtube.com/@phasehumans',
        '/changelog': '/docs/changelog',
        // 302, not the default 301/308: browsers cache permanent redirects, so a later change would not reach them
        '/blog': { status: 302, destination: '/me' },
        '/llm.txt': '/llms.txt',
        // the Live previews page became the Agent computer page (20 Dec 2026)
        '/docs/previews': '/docs/computer/',
        '/login': 'https://app.trydecember.com/login',
    },
    integrations: [mdx()],
    markdown: {
        rehypePlugins: [blogExternalLinksNewTab],
        shikiConfig: {
            theme: codeTheme,
            transformers: [shellPromptTransformer],
        },
    },
    vite: {
        envDir: rootDir,
        plugins: [tailwindcss()],
        define: {
            'import.meta.env.WEB_URL': JSON.stringify(
                process.env.WEB_URL ||
                    (process.env.NODE_ENV === 'production'
                        ? 'https://trydecember.com'
                        : 'http://localhost:2000')
            ),
            'import.meta.env.APP_URL': JSON.stringify(
                process.env.APP_URL ||
                    (process.env.NODE_ENV === 'production'
                        ? 'https://app.trydecember.com'
                        : 'http://localhost:3000')
            ),
            'import.meta.env.SERVER_URL': JSON.stringify(
                process.env.SERVER_URL ||
                    (process.env.NODE_ENV === 'production'
                        ? 'https://api.trydecember.com'
                        : 'http://localhost:4000')
            ),
        },
    },
})
