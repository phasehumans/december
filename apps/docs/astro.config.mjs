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

export default defineConfig({
    site: 'https://trydecember.com',
    output: 'static',
    server: {
        port: 2000,
    },
    preview: {
        port: 2000,
    },
    redirects: {
        '/install': 'https://www.npmjs.com/package/@trydecember/cli',
        '/pricing': 'https://app.trydecember.com/settings/billing',
        '/settings/billing': 'https://app.trydecember.com/settings/billing',
        '/settings/usage': 'https://app.trydecember.com/settings/usage',
        '/twitter': 'https://x.com/phasehumans',
        '/x': 'https://x.com/phasehumans',
        '/youtube': 'https://www.youtube.com/@phasehumans',
        '/yt': 'https://www.youtube.com/@phasehumans',
        '/changelog': '/docs/changelog',
        // 302, not the default 301/308: browsers cache permanent redirects, so a later change would not reach them
        '/blog': { status: 302, destination: '/me' },
        '/llm.txt': '/llms.txt',
        '/llms-full.txt': '/llms.txt',
        '/login': 'https://app.trydecember.com/login',
    },
    integrations: [mdx()],
    markdown: {
        shikiConfig: {
            theme: 'github-light',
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
