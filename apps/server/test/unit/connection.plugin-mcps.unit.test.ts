import { describe, expect, it } from 'bun:test'

import { pluginMcpNames } from '../../src/modules/connection/connection.utils'

// M1-A: the + menu lists the mcp servers of plugins, by the rules of a run
describe('pluginMcpNames', () => {
    it('lists the servers of plugins that are on, with the plugin name', () => {
        expect(
            pluginMcpNames({
                plugins: [
                    {
                        name: 'pr-tools',
                        enabled: true,
                        mcpServers: {
                            github: { command: 'node', args: ['x.js'] },
                            sentry: { url: 'https://mcp.sentry.dev/sse' },
                        },
                    },
                    { name: 'off', enabled: false, mcpServers: { quiet: { command: 'x' } } },
                ],
                servers: [],
            })
        ).toEqual([
            { name: 'github', plugin: 'pr-tools' },
            { name: 'sentry', plugin: 'pr-tools' },
        ])
    })

    it('skips a name a saved server that is on has, or an earlier plugin has', () => {
        expect(
            pluginMcpNames({
                plugins: [
                    { name: 'a', enabled: true, mcpServers: { linear: { command: 'x' } } },
                    {
                        name: 'b',
                        enabled: true,
                        mcpServers: { linear: { command: 'y' }, docs: { url: 'https://d' } },
                    },
                    { name: 'c', enabled: true, mcpServers: { notion: { command: 'z' } } },
                ],
                servers: [
                    { name: 'docs', enabled: true },
                    { name: 'notion', enabled: false },
                ],
            })
        ).toEqual([
            { name: 'linear', plugin: 'a' },
            { name: 'notion', plugin: 'c' },
        ])
    })

    it('skips a server with no command or url, and a bad name', () => {
        expect(
            pluginMcpNames({
                plugins: [
                    {
                        name: 'a',
                        enabled: true,
                        mcpServers: { empty: {}, 'bad name': { command: 'x' }, list: [] },
                    },
                ],
                servers: [],
            })
        ).toEqual([])
    })
})
