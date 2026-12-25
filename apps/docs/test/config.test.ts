import { describe, expect, it } from 'bun:test'

import astroConfig from '../astro.config.mjs'

describe('apps/docs astro configuration', () => {
    const rawConfig = astroConfig as Record<string, any>

    it('configures canonical production site url', () => {
        expect(astroConfig.site).toBe('https://trydecember.com')
    })

    it('sets output mode to static for pre-rendering', () => {
        expect(astroConfig.output).toBe('static')
    })

    it('uses port 2000 for local dev and preview servers', () => {
        expect(rawConfig.server?.port).toBe(2000)
        expect(rawConfig.preview?.port).toBe(2000)
    })

    it('configures mdx integration and github-light shiki theme', () => {
        expect(Array.isArray(rawConfig.integrations)).toBe(true)
        const integrationNames = (rawConfig.integrations ?? []).map((i: any) => i?.name)
        expect(integrationNames).toContain('@astrojs/mdx')

        expect(rawConfig.markdown?.shikiConfig?.theme).toBe('github-light')
    })

    it('defines meta environment variables in vite define', () => {
        expect(rawConfig.vite?.define).toBeDefined()
        const defines = rawConfig.vite?.define as Record<string, string> | undefined
        expect(defines).toBeDefined()
        if (defines) {
            expect(defines['import.meta.env.WEB_URL']).toBeDefined()
            expect(defines['import.meta.env.APP_URL']).toBeDefined()
            expect(defines['import.meta.env.SERVER_URL']).toBeDefined()
        }
    })

    it('configures social and changelog redirects', () => {
        expect(rawConfig.redirects).toBeDefined()
        expect(rawConfig.redirects['/twitter']).toBe('https://x.com/phasehumans')
        expect(rawConfig.redirects['/x']).toBe('https://x.com/phasehumans')
        expect(rawConfig.redirects['/youtube']).toBe('https://www.youtube.com/@phasehumans')
        expect(rawConfig.redirects['/yt']).toBe('https://www.youtube.com/@phasehumans')
        expect(rawConfig.redirects['/changelog']).toBe('/docs/changelog')
        expect(rawConfig.redirects['/blog']).toEqual({ status: 302, destination: '/me' })
        expect(rawConfig.redirects['/blogs']).toBeUndefined()
    })

    it('serves the installer scripts and sends /install to install.sh', async () => {
        expect(rawConfig.redirects['/install']).toEqual({ status: 302, destination: '/install.sh' })

        const publicFile = (name: string) =>
            Bun.file(new URL(`../public/${name}`, import.meta.url).pathname).text()

        expect(await publicFile('_redirects')).toContain('/install             /install.sh')
        const headers = await publicFile('_headers')
        expect(headers).toContain('/install.sh\n  Content-Type: text/plain; charset=utf-8')
        expect(headers).toContain('/install.ps1\n  Content-Type: text/plain; charset=utf-8')

        // Both scripts stop on a wrong checksum, and use npm only as the safety net.
        const sh = await publicFile('install.sh')
        expect(sh).toContain('Checksum does not match')
        expect(sh).toContain('npm_fallback')
        expect(sh.trimEnd().endsWith('main "$@"')).toBe(true)

        const ps1 = await publicFile('install.ps1')
        expect(ps1).toContain('Checksum does not match')
        expect(ps1).toContain('Install-WithNpm')
        // The default Windows policy blocks npm.ps1 and script modules.
        const code = ps1.replace(/^\s*#.*$/gm, '')
        expect(code).toContain('& npm.cmd install')
        expect(code).not.toContain('& npm install')
        expect(code).not.toMatch(/Expand-Archive|Get-FileHash/)

        // Both scripts ask the new binary for ripgrep, and go on when that step fails.
        expect(sh).toContain('december" doctor --ripgrep')
        expect(code).toContain('@("doctor", "--ripgrep")')
        for (const script of [sh, ps1]) {
            expect(script).toContain(
                'ripgrep was not installed. December downloads it on the first start.'
            )
        }
        // Windows PowerShell 5.1 reads a file with no BOM as ANSI, so keep it ASCII.
        expect(/^\p{ASCII}*$/u.test(ps1)).toBe(true)
    })
})
