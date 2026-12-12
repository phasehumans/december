// "Connect the tools you already use" on the landing page: one list of tools.
//
// The plugins are the marketplace that is built into the product (packages/shared). Each logo is
// the logo that the Connections page of the web app shows for that plugin. So a new plugin comes
// on the page with no edit here, when the web app has a logo for it. Not on the page: the plugins
// of HIDDEN_PLUGINS, and the plugins that have no logo of their own (Fetch, Filesystem, Memory
// and Sequential Thinking share the mark of the MCP project, and four equal marks look wrong).
//
// The servers are well-known services that publish an MCP server. December starts a local server
// with a command, and it adds a hosted server by its address and a key in a header. It has no
// sign-in in a browser. So a service is in the list only when its own docs give one of these two
// ways (read on 10, 11 and 12 Dec 2026). `via` is that command or address, and `docs` is the page.
// Not in this list, because their servers need a sign-in in a browser or are no longer
// maintained: Notion, Vercel, GitLab, PagerDuty, Asana, HubSpot, Webflow, Prisma, Auth0, Atlassian
// (an admin must allow a token), Figma (the local server needs the desktop app), Snyk, CircleCI,
// Elasticsearch, Salesforce, Snowflake, E2B and ElevenLabs.
//
// Some of these are on the page before December connects to them: see LATER.
//
// The servers of WIDE_SERVERS show only on wide screens (lg and up). They come last in the list,
// so a phone (6 in a row) and a tablet (15 in a row) show the same full rows as before, and a
// wide screen (20 in a row) gets one more full row.
//
// The logo of a server is the logo of the web app (`app`) when it has one. If not, it is a mark
// from data/tool-logos.json (`mark`): Simple Icons 16.40.0 (CC0 license) and
// @lobehub/icons-static-svg 1.107.0 (MIT license), the colours and the path data only.
// Each mark belongs to its owner.
import { BUILT_IN_MARKETPLACE } from '../../../../packages/shared/src/plugin-catalog'
import {
    BRAND_LOGOS,
    logoForCatalogName,
    type LogoArt,
    type LogoKey,
} from '../../../web/src/features/connections/lib/brandLogos'
import toolLogos from '../data/tool-logos.json'

export type { LogoArt }

export interface LandingTool {
    title: string
    logo: LogoArt
    /** 'later': December does not connect to it today */
    kind: 'plugin' | 'server' | 'later'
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
    /** true: a server of WIDE_SERVERS, on the page only on wide screens */
    wideOnly: boolean
}

// The marketplace names its plugins in lower case ("brave-search"). These are the brand names.
const TITLES: Record<string, string> = {
    github: 'GitHub',
    playwright: 'Playwright',
    puppeteer: 'Puppeteer',
    context7: 'Context7',
    'brave-search': 'Brave Search',
    fetch: 'Fetch',
    postgres: 'PostgreSQL',
    sqlite: 'SQLite',
    filesystem: 'Filesystem',
    memory: 'Memory',
    'sequential-thinking': 'Sequential Thinking',
    slack: 'Slack',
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

// Plugins that have a better mark in data/tool-logos.json than the one-colour mark of the web
// app (asked for on 11 Dec 2026): the drawings of devicon 2.17.0 (MIT license) for PostgreSQL
// and Puppeteer, and the square sign of the logo of context7.com.
const PLUGIN_MARKS: Record<string, string> = {
    postgres: 'postgresql',
    puppeteer: 'puppeteer',
    context7: 'context7',
}

const marks: Record<string, { art: unknown }> = toolLogos

const plugins = BUILT_IN_MARKETPLACE.plugins
    .filter((plugin) => !HIDDEN_PLUGINS.has(plugin.name))
    .map((plugin) => {
        const key = logoForCatalogName(plugin.name)
        const better = marks[PLUGIN_MARKS[plugin.name] ?? '']
        return {
            title: TITLES[plugin.name] ?? titleFromName(plugin.name),
            logo: better ? (better.art as LogoArt) : key ? BRAND_LOGOS[key] : null,
            // the reference servers of the MCP project have no logo of their own: they share its mark
            hasOwnLogo: key !== undefined && key !== 'mcp',
        }
    })

interface Server {
    title: string
    via: string
    docs: string
    app?: LogoKey
    mark?: string
}

const SERVERS: Server[] = [
    {
        title: 'Linear',
        via: 'https://mcp.linear.app/mcp',
        docs: 'https://linear.app/docs/mcp',
        app: 'linear',
    },
    {
        title: 'Sentry',
        via: 'https://mcp.sentry.dev/mcp',
        docs: 'https://docs.sentry.io/product/sentry-mcp/',
        app: 'sentry',
    },
    {
        title: 'Stripe',
        via: 'https://mcp.stripe.com',
        docs: 'https://docs.stripe.com/mcp',
        app: 'stripe',
    },
    {
        title: 'Supabase',
        via: 'https://mcp.supabase.com/mcp',
        docs: 'https://supabase.com/docs/guides/getting-started/mcp',
        app: 'supabase',
    },
    {
        title: 'Datadog',
        via: 'https://mcp.datadoghq.com/v1/mcp',
        docs: 'https://docs.datadoghq.com/bits_ai/mcp_server/',
        mark: 'datadog',
    },
    {
        title: 'Cloudflare',
        via: 'https://mcp.cloudflare.com/mcp',
        docs: 'https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/',
        mark: 'cloudflare',
    },
    {
        title: 'AWS',
        via: 'uvx awslabs.aws-api-mcp-server@latest',
        docs: 'https://awslabs.github.io/mcp/servers/aws-api-mcp-server',
        mark: 'aws',
    },
    {
        title: 'Azure',
        via: 'npx -y @azure/mcp@latest server start',
        docs: 'https://learn.microsoft.com/en-us/azure/developer/azure-mcp-server/get-started',
        mark: 'azure',
    },
    {
        title: 'Google Cloud',
        via: 'npx -y @google-cloud/gcloud-mcp',
        docs: 'https://github.com/googleapis/gcloud-mcp',
        mark: 'googlecloud',
    },
    {
        title: 'Firebase',
        via: 'npx -y firebase-tools@latest mcp',
        docs: 'https://firebase.google.com/docs/ai-assistance/mcp-server',
        mark: 'firebase',
    },
    {
        title: 'Neon',
        via: 'https://mcp.neon.tech/mcp',
        docs: 'https://neon.com/docs/ai/neon-mcp-server',
        mark: 'neon',
    },
    {
        title: 'MongoDB',
        via: 'npx -y mongodb-mcp-server@latest',
        docs: 'https://github.com/mongodb-js/mongodb-mcp-server',
        mark: 'mongodb',
    },
    {
        title: 'Redis',
        via: 'uvx --from redis-mcp-server@latest redis-mcp-server',
        docs: 'https://github.com/redis/mcp-redis',
        mark: 'redis',
    },
    {
        title: 'PlanetScale',
        via: 'https://mcp.pscale.dev/mcp/planetscale',
        docs: 'https://planetscale.com/docs/connect/mcp',
        mark: 'planetscale',
    },
    {
        title: 'ClickHouse',
        via: 'uv run --with mcp-clickhouse --python 3.12 mcp-clickhouse',
        docs: 'https://github.com/ClickHouse/mcp-clickhouse',
        mark: 'clickhouse',
    },
    {
        title: 'Upstash',
        via: 'https://mcp.upstash.com/mcp',
        docs: 'https://upstash.com/docs/redis/integrations/mcp',
        app: 'upstash',
    },
    {
        title: 'Qdrant',
        via: 'uvx mcp-server-qdrant',
        docs: 'https://github.com/qdrant/mcp-server-qdrant',
        mark: 'qdrant',
    },
    {
        title: 'Convex',
        via: 'npx -y convex@latest mcp start',
        docs: 'https://docs.convex.dev/ai/convex-mcp-server',
        mark: 'convex',
    },
    {
        title: 'PostHog',
        via: 'https://mcp.posthog.com/mcp',
        docs: 'https://posthog.com/docs/model-context-protocol',
        mark: 'posthog',
    },
    {
        title: 'Grafana',
        via: 'uvx mcp-grafana',
        docs: 'https://github.com/grafana/mcp-grafana',
        mark: 'grafana',
    },
    {
        title: 'SonarQube',
        via: 'docker run -i --rm --init --pull=always -e SONARQUBE_TOKEN -e SONARQUBE_ORG sonarsource/sonarqube-mcp',
        docs: 'https://docs.sonarsource.com/sonarqube-mcp-server/',
        mark: 'sonarqube',
    },
    {
        title: 'Buildkite',
        via: 'https://mcp.buildkite.com/direct',
        docs: 'https://buildkite.com/docs/apis/mcp-server',
        mark: 'buildkite',
    },
    {
        title: 'Terraform',
        via: 'https://mcp.terraform.io/mcp',
        docs: 'https://github.com/hashicorp/terraform-mcp-server',
        mark: 'terraform',
    },
    {
        title: 'Pulumi',
        via: 'https://mcp.ai.pulumi.com/mcp',
        docs: 'https://www.pulumi.com/docs/iac/guides/ai-integration/mcp-server/',
        mark: 'pulumi',
    },
    {
        title: 'Netlify',
        via: 'npx -y @netlify/mcp',
        docs: 'https://docs.netlify.com/build/build-with-ai/netlify-mcp-server/',
        mark: 'netlify',
    },
    {
        title: 'Render',
        via: 'https://mcp.render.com/mcp',
        docs: 'https://render.com/docs/mcp-server',
        mark: 'render',
    },
    {
        title: 'Chrome DevTools',
        via: 'npx -y chrome-devtools-mcp@latest',
        docs: 'https://github.com/ChromeDevTools/chrome-devtools-mcp',
        mark: 'chromedevtools',
    },
    {
        title: 'Firecrawl',
        via: 'https://mcp.firecrawl.dev/v2/mcp',
        docs: 'https://docs.firecrawl.dev/mcp-server',
        mark: 'firecrawl',
    },
    {
        title: 'Exa',
        via: 'https://mcp.exa.ai/mcp',
        docs: 'https://docs.exa.ai/reference/exa-mcp',
        mark: 'exa',
    },
    {
        title: 'Tavily',
        via: 'npx -y tavily-mcp@latest',
        docs: 'https://docs.tavily.com/documentation/mcp',
        mark: 'tavily',
    },
    {
        title: 'Perplexity',
        via: 'https://api.perplexity.ai/mcp',
        docs: 'https://docs.perplexity.ai/guides/mcp-server',
        mark: 'perplexity',
    },
    {
        title: 'Hugging Face',
        via: 'https://huggingface.co/mcp',
        docs: 'https://github.com/huggingface/hf-mcp-server',
        mark: 'huggingface',
    },
    {
        title: 'Intercom',
        via: 'https://mcp.intercom.com/mcp',
        docs: 'https://developers.intercom.com/docs/guides/mcp',
        mark: 'intercom',
    },
    {
        title: 'Shopify',
        via: 'npx -y @shopify/dev-mcp@latest',
        docs: 'https://shopify.dev/docs/apps/build/devmcp',
        mark: 'shopify',
    },
    {
        title: 'PayPal',
        via: 'npx -y @paypal/mcp --tools=all',
        docs: 'https://developer.paypal.com/tools/mcp-server/',
        mark: 'paypal',
    },
    {
        title: 'Resend',
        via: 'https://mcp.resend.com/mcp',
        docs: 'https://resend.com/docs/knowledge-base/mcp-server',
        mark: 'resend',
    },
    {
        title: 'Sanity',
        via: 'https://mcp.sanity.io',
        docs: 'https://www.sanity.io/docs/compute-and-ai/mcp-server',
        mark: 'sanity',
    },
]

// 20 more servers for wide screens only (asked for on 12 Dec 2026), with the same rules as
// SERVERS: each `via` and `docs` is from the docs of the service, read on 12 Dec 2026. Keep
// this list at 20, so a wide screen shows full rows of 20.
const WIDE_SERVERS: Server[] = [
    {
        title: 'DigitalOcean',
        via: 'https://mcp.digitalocean.com/mcp',
        docs: 'https://github.com/digitalocean-labs/mcp-digitalocean',
        mark: 'digitalocean',
    },
    {
        title: 'CockroachDB',
        via: 'https://cockroachlabs.cloud/mcp',
        docs: 'https://docs.cockroachlabs.com/docs/cockroachcloud/connect-to-the-cockroachdb-cloud-mcp-server',
        mark: 'cockroachlabs',
    },
    {
        title: 'Neo4j',
        via: 'uvx mcp-neo4j-cypher@0.6.0 --transport stdio',
        docs: 'https://github.com/neo4j-contrib/mcp-neo4j/tree/main/servers/mcp-neo4j-cypher',
        mark: 'neo4j',
    },
    {
        title: 'InfluxDB',
        via: 'npx -y @influxdata/influxdb3-mcp-server@2.1.0',
        docs: 'https://github.com/influxdata/influxdb3_mcp_server',
        mark: 'influxdb',
    },
    {
        title: 'Appwrite',
        via: 'uvx mcp-server-appwrite',
        docs: 'https://appwrite.io/docs/advanced/self-hosting/mcp',
        mark: 'appwrite',
    },
    {
        title: 'New Relic',
        via: 'https://mcp.newrelic.com/mcp/',
        docs: 'https://docs.newrelic.com/docs/agentic-ai/mcp/setup/',
        mark: 'newrelic',
    },
    {
        title: 'Dynatrace',
        via: 'npx -y @dynatrace-oss/dynatrace-mcp-server@latest',
        docs: 'https://github.com/dynatrace-oss/dynatrace-mcp',
        mark: 'dynatrace',
    },
    {
        title: 'Better Stack',
        via: 'https://mcp.betterstack.com',
        docs: 'https://betterstack.com/docs/getting-started/integrations/mcp/',
        mark: 'betterstack',
    },
    {
        title: 'Rollbar',
        via: 'npx -y @rollbar/mcp-server@latest',
        docs: 'https://github.com/rollbar/rollbar-mcp-server',
        mark: 'rollbar',
    },
    {
        title: 'Postman',
        via: 'https://mcp.postman.com/minimal',
        docs: 'https://github.com/postmanlabs/postman-mcp-server',
        mark: 'postman',
    },
    {
        title: 'Argo CD',
        via: 'npx argocd-mcp@latest stdio',
        docs: 'https://github.com/argoproj-labs/mcp-for-argocd',
        mark: 'argo',
    },
    {
        title: 'HashiCorp Vault',
        via: 'docker run -i --rm -e VAULT_ADDR -e VAULT_TOKEN hashicorp/vault-mcp-server',
        docs: 'https://github.com/hashicorp/vault-mcp-server',
        mark: 'vault',
    },
    {
        title: 'Weights & Biases',
        via: 'https://mcp.withwandb.com/mcp',
        docs: 'https://docs.coreweave.com/platform/mcp-server',
        mark: 'weightsandbiases',
    },
    {
        title: 'Replicate',
        via: 'npx -y replicate-mcp',
        docs: 'https://replicate.com/docs/reference/mcp',
        mark: 'replicate',
    },
    {
        title: 'Razorpay',
        via: 'https://mcp.razorpay.com/mcp',
        docs: 'https://github.com/razorpay/razorpay-mcp-server',
        mark: 'razorpay',
    },
    {
        title: 'Adyen',
        via: 'npx -y @adyen/mcp --env=TEST',
        docs: 'https://github.com/Adyen/adyen-mcp',
        mark: 'adyen',
    },
    {
        title: 'Mailgun',
        via: 'npx -y @mailgun/mcp-server',
        docs: 'https://github.com/mailgun/mailgun-mcp-server',
        mark: 'mailgun',
    },
    {
        title: 'Contentful',
        via: 'npx -y @contentful/mcp-server',
        docs: 'https://github.com/contentful/contentful-mcp-server',
        mark: 'contentful',
    },
    {
        title: 'Cloudinary',
        via: 'npx -y --package @cloudinary/asset-management-mcp -- mcp start',
        docs: 'https://cloudinary.com/documentation/cloudinary_llm_mcp',
        mark: 'cloudinary',
    },
    {
        title: 'Google Maps',
        via: 'https://mapstools.googleapis.com/mcp',
        docs: 'https://developers.google.com/maps/ai/grounding-lite',
        mark: 'googlemaps',
    },
]

const withLogo =
    (wideOnly: boolean) =>
    ({ title, via, docs, app, mark }: Server): LandingServer[] => {
        const logo = app
            ? BRAND_LOGOS[app]
            : mark && marks[mark]
              ? (marks[mark].art as LogoArt)
              : null
        return logo ? [{ title, via, docs, logo, wideOnly }] : []
    }

/**
 * the servers that have a logo: a server with no logo is not on the page. The servers of
 * WIDE_SERVERS come last.
 */
export const landingServers: LandingServer[] = [
    ...SERVERS.flatMap(withLogo(false)),
    ...WIDE_SERVERS.flatMap(withLogo(true)),
]

interface Later {
    title: string
    app?: LogoKey
    mark?: string
}

// Tools that are on the page before December connects to them. The owner asked for this on
// 11 Dec 2026: the product adds them later, and the page shows their logos now. Each is a tool
// that Devin lists as a connector. When December connects to one, move it to SERVERS with its
// command or address.
const LATER: Later[] = [
    // their servers need a sign-in in a browser, which December does not have
    { title: 'GitLab', app: 'gitlab' },
    { title: 'Notion', app: 'notion' },
    { title: 'Vercel', app: 'vercel' },
    { title: 'Asana', mark: 'asana' },
    { title: 'HubSpot', mark: 'hubspot' },
    { title: 'PagerDuty', mark: 'pagerduty' },
    { title: 'Prisma', mark: 'prisma' },
    { title: 'Snyk', mark: 'snyk' },
    // the local server needs the desktop app and a paid seat
    { title: 'Figma', app: 'figma' },
    // a token works only when an admin of the site allows it
    { title: 'Jira', mark: 'jira' },
    { title: 'Confluence', mark: 'confluence' },
    // the local server is deprecated
    { title: 'CircleCI', mark: 'circleci' },
    // the server has no package to run: a user must download and build it
    { title: 'Docker', mark: 'docker' },
    // their docs are not read yet
    { title: 'Bitbucket', mark: 'bitbucket' },
    { title: 'Airtable', mark: 'airtable' },
    { title: 'Zapier', mark: 'zapier' },
]

export const landingLater: { title: string; logo: LogoArt }[] = LATER.flatMap(
    ({ title, app, mark }) => {
        const logo = app
            ? BRAND_LOGOS[app]
            : mark && marks[mark]
              ? (marks[mark].art as LogoArt)
              : null
        return logo ? [{ title, logo }] : []
    }
)

const asServerTool = ({ title, logo, wideOnly }: LandingServer): LandingTool => ({
    title,
    logo,
    kind: 'server',
    wideOnly,
})

/**
 * The list of the page: the plugins that have a logo of their own, then the servers, then the
 * tools that December connects to later. Last, the servers for wide screens only: they come
 * after all the others, so hiding them on a smaller screen leaves the other rows as they are.
 */
export const landingTools: LandingTool[] = [
    ...plugins.flatMap(({ title, logo, hasOwnLogo }) =>
        hasOwnLogo && logo ? [{ title, logo, kind: 'plugin' as const, wideOnly: false }] : []
    ),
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
