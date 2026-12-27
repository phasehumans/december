// "Connect the tools you already use" on the landing page: one list of tools.
//
// The plugins are the marketplace that is built into the product (packages/shared), the same
// list as Connections > Plugins (decided 20 Dec 2026, Q2-a in review HGBwnW5mucPUui2mjTvhir). Each
// logo is the logo that the Connections page shows for that plugin, so a new plugin comes on the
// page with no edit here. Not on the page: the plugins of HIDDEN_PLUGINS, and the plugins that
// have no logo of their own (Fetch, Filesystem, Memory and Sequential Thinking share the mark of
// the MCP project, and four equal marks look wrong).
//
// Some tools are on the page before December connects to them: see LATER.
//
// The grid has 15 tiles in a row (sm) and 20 (lg). The last WIDE_COUNT plugins show only on wide
// screens and come last, so each width shows full rows.
//
// A logo is the logo of the web app (brandLogos.ts), or a mark of toolLogos.json: Simple Icons
// 16.40.0 (CC0 license), @lobehub/icons-static-svg 1.107.0 and the Devin marketplace (MIT
// license). Each mark belongs to its owner.
import { BUILT_IN_MARKETPLACE } from '../../../../packages/shared/src/plugin-catalog'
import {
    LOGOS,
    logoForCatalogName,
    type LogoArt,
    type LogoKey,
} from '../../../web/src/features/connections/lib/brandLogos'
import toolLogos from '../../../web/src/features/connections/lib/toolLogos.json'

import type { CatalogMcpServer } from '../../../../packages/shared/src/plugin-catalog'

export type { LogoArt }

export interface LandingTool {
    title: string
    logo: LogoArt
    /** 'later': December does not connect to it today */
    kind: 'plugin' | 'later'
    /** true: the tile shows only on wide screens (lg and up) */
    wideOnly: boolean
}

export interface LandingServer {
    title: string
    /** the command that starts the server, or the address of the hosted server */
    via: string
    /** the page of the service that gives `via` */
    docs: string
    logo: LogoArt
    /** true: one of the last WIDE_COUNT plugins, on the page only on wide screens */
    wideOnly: boolean
}

/** "brave-search" to "Brave Search", for a plugin that has no brand name above */
export const titleFromName = (name: string): string =>
    name
        .split('-')
        .filter(Boolean)
        .map((word) => word[0].toUpperCase() + word.slice(1))
        .join(' ')

// Taken off the landing page on 11 Dec 2026: the owner did not want its logo in the list.
// The plugin is still in the product.
const HIDDEN_PLUGINS = new Set(['playwright'])

// Plugins that have a better mark in toolLogos.json than the one-colour mark of the web
// app (asked for on 11 Dec 2026): the drawings of devicon 2.17.0 (MIT license) for PostgreSQL
// and Puppeteer, and the square sign of the logo of context7.com.
const PLUGIN_MARKS: Record<string, string> = {
    postgres: 'postgresql',
    puppeteer: 'puppeteer',
    context7: 'context7',
}

const marks: Record<string, { art: unknown }> = toolLogos

// The web app is dark, so a black mark there (Ref, Pinecone, Axiom, the letters of AWS) is drawn
// in this light ink. The landing page is white: here the same marks are black.
const LIGHT_INK = /#EDEDED/gi
const SVG_DATA = 'data:image/svg+xml;base64,'

/** the logo for a white page: the light ink of the web app becomes black */
export const onWhite = (logo: LogoArt): LogoArt => {
    if (logo.kind === 'paths') {
        return {
            ...logo,
            paths: logo.paths.map((path) => ({
                ...path,
                fill: path.fill.replace(LIGHT_INK, '#000000'),
            })),
        }
    }
    if (logo.kind === 'image' && logo.src.startsWith(SVG_DATA)) {
        const svg = Buffer.from(logo.src.slice(SVG_DATA.length), 'base64').toString('utf-8')
        const dark = svg.replace(LIGHT_INK, '#000000')
        return dark === svg
            ? logo
            : { ...logo, src: SVG_DATA + Buffer.from(dark, 'utf-8').toString('base64') }
    }
    return logo
}

/** the command that starts a server, or the address of a hosted one */
const viaOf = (server: CatalogMcpServer) =>
    'command' in server ? [server.command, ...server.args].join(' ') : server.url

// the plugins with a logo of their own, in the order of the marketplace
const listed = BUILT_IN_MARKETPLACE.plugins
    .filter((plugin) => !HIDDEN_PLUGINS.has(plugin.name))
    .flatMap((plugin) => {
        const key = logoForCatalogName(plugin.name)
        const better = marks[PLUGIN_MARKS[plugin.name] ?? '']
        // the reference servers of the MCP project have no logo of their own: they share its mark
        if (!key || key === 'mcp') return []
        const server = Object.values(plugin.mcpServers)[0]
        if (!server) return []
        return [
            {
                title: plugin.title,
                via: viaOf(server),
                docs: plugin.docs ?? '',
                needsSignIn: 'auth' in server && server.auth === 'oauth',
                logo: onWhite(better ? (better.art as LogoArt) : LOGOS[key]),
            },
        ]
    })

/** the plugins for wide screens only: they fill one more row of 20 */
const WIDE_COUNT = 10

// the tools with a sign-in in the browser are ones that people know, so they are not in the
// row for wide screens only: they come before it
const withKeys = listed.filter((plugin) => !plugin.needsSignIn)
const plugins = [
    ...withKeys.slice(0, -WIDE_COUNT),
    ...listed.filter((plugin) => plugin.needsSignIn),
    ...withKeys.slice(-WIDE_COUNT),
]

/** the plugins of the page, each with the command or the address of its server */
export const landingServers: LandingServer[] = plugins.map(
    ({ needsSignIn: _, ...plugin }, index) => ({
        ...plugin,
        wideOnly: index >= plugins.length - WIDE_COUNT,
    })
)

interface Later {
    title: string
    app?: LogoKey
    mark?: string
}

// Tools that are on the page before December connects to them. The owner asked for this on
// 11 Dec 2026: the product adds them later, and the page shows their logos now. Each is a tool
// that Devin lists as a connector. When December connects to one, add it to the marketplace.
const LATER: Later[] = [
    // their sign-in pages take only the apps they know, and December is not one of them yet
    { title: 'Vercel', app: 'vercel' },
    { title: 'Asana', mark: 'asana' },
    { title: 'PagerDuty', mark: 'pagerduty' },
    { title: 'Razorpay', mark: 'razorpay' },
    { title: 'Figma', app: 'figma' },
    // the hosted server did not answer (26 Dec 2026)
    { title: 'Snyk', mark: 'snyk' },
    // the local server is deprecated
    { title: 'CircleCI', mark: 'circleci' },
    // the server has no package to run: a user must download and build it
    { title: 'Docker', mark: 'docker' },
    // their servers run in Docker, which the agent computer does not have
    { title: 'SonarQube', mark: 'sonarqube' },
    { title: 'HashiCorp Vault', mark: 'vault' },
    // the server needs a sign-in in a browser or a key file
    { title: 'Google Cloud', mark: 'googlecloud' },
    { title: 'Firebase', mark: 'firebase' },
    // a key lasts 15 minutes, so a saved key cannot work
    { title: 'Plaid', mark: 'plaid' },
    // the server needs Node 22, and the agent computer has Node 20
    { title: 'Pinecone', mark: 'pinecone' },
    // their docs are not read yet
    { title: 'Bitbucket', mark: 'bitbucket' },
]

export const landingLater: { title: string; logo: LogoArt }[] = LATER.flatMap(
    ({ title, app, mark }) => {
        const logo = app ? LOGOS[app] : mark && marks[mark] ? (marks[mark].art as LogoArt) : null
        return logo ? [{ title, logo: onWhite(logo) }] : []
    }
)

const asServerTool = ({ title, logo, wideOnly }: LandingServer): LandingTool => ({
    title,
    logo,
    kind: 'plugin',
    wideOnly,
})

/**
 * The list of the page: the plugins that have a logo of their own, then the tools that December
 * connects to later. Last, the plugins for wide screens only: they come after all the others, so
 * hiding them on a smaller screen leaves the other rows as they are.
 */
export const landingTools: LandingTool[] = [
    ...landingServers.filter((server) => !server.wideOnly).map(asServerTool),
    ...landingLater.map(({ title, logo }) => ({
        title,
        logo,
        kind: 'later' as const,
        wideOnly: false,
    })),
    ...landingServers.filter((server) => server.wideOnly).map(asServerTool),
]

/** the number of plugins on the page */
export const pluginCount = landingTools.filter((tool) => tool.kind === 'plugin').length
