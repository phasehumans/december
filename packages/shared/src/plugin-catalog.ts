/**
 * The plugin marketplace that is built in, shared by the cli (`december plugin`) and the
 * web (Connections > Plugins), so a name means the same plugin in both. Each entry
 * installs as a plugin folder with a plugin.json and an mcp.json. Entries list real,
 * published MCP servers only, each checked against its own docs page (`docs`).
 *
 * A server runs as a command, or is hosted at an address. `${NAME}` in an argument, an
 * address or a header is filled in from the secret NAME: in a cloud session from the
 * Secrets page, in the cli from the environment. A header whose secret is not set is
 * not sent. Not here: servers that need a sign-in in the browser (OAuth), Docker, or a
 * key file (review HGBwnW5mucPUui2mjTvhir).
 */

export type CatalogMcpServer =
    | {
          command: string
          args: string[]
          /** environment of the server; a value can read a secret: { ACCESS_TOKEN: '${SQUARE_ACCESS_TOKEN}' } */
          env?: Record<string, string>
          /** the arguments in a cloud session, where the computer differs from a laptop
           * (a headless Chromium at a fixed path) */
          cloudArgs?: string[]
      }
    | { url: string; transport: 'http' | 'sse'; headers?: Record<string, string> }

/** a value a plugin reads from the Secrets page (or the environment, in the cli) */
export interface CatalogSecret {
    name: string
    /** what it is, for the field of the install dialog: "API key", "Site, like datadoghq.com" */
    label: string
    /** a value that is not secret: a host, a region, an id */
    setting?: boolean
    /** the server starts without it */
    optional?: boolean
}

export interface BuiltInMarketplaceEntry {
    /** the install name: `december plugin install linear` */
    name: string
    /** the brand name people see */
    title: string
    /** one short line */
    description: string
    category: string
    author: string
    version: string
    /** the tool's own page about its MCP server */
    docs?: string
    /** where the key is made */
    keyUrl?: string
    secrets?: CatalogSecret[]
    /** the names of the secrets the plugin needs before it works (the ones not optional) */
    env?: string[]
    /** suggested install scope in the cli */
    defaultScope?: 'user' | 'project'
    mcpServers: Record<string, CatalogMcpServer>
}

export interface BuiltInMarketplace {
    name: string
    owner: string
    description: string
    plugins: BuiltInMarketplaceEntry[]
}

export const BUILT_IN_MARKETPLACE_NAME = 'december-official'

/** an entry with `env` made from its secrets, so the two never differ */
const entry = (plugin: Omit<BuiltInMarketplaceEntry, 'env'>): BuiltInMarketplaceEntry => ({
    ...plugin,
    env: (plugin.secrets ?? []).filter((secret) => !secret.optional).map((secret) => secret.name),
})

/** the server of an entry as one plugin file has it: a command, or an address and headers */
export const catalogServerConfig = (
    server: CatalogMcpServer,
    where: 'cloud' | 'local'
): CatalogMcpServer => {
    if ('command' in server) {
        return {
            command: server.command,
            args: [...(where === 'cloud' && server.cloudArgs ? server.cloudArgs : server.args)],
            ...(server.env ? { env: { ...server.env } } : {}),
        }
    }
    return {
        url: server.url,
        transport: server.transport,
        ...(server.headers ? { headers: { ...server.headers } } : {}),
    }
}

export const BUILT_IN_MARKETPLACE: BuiltInMarketplace = {
    name: BUILT_IN_MARKETPLACE_NAME,
    owner: 'December Team',
    description: 'MCP servers and plugins maintained with December',
    plugins: [
        entry({
            name: 'github',
            title: 'GitHub',
            description: 'Repos, issues and pull requests',
            category: 'Code & CI',
            author: 'GitHub',
            version: '1.1.0',
            docs: 'https://github.com/github/github-mcp-server',
            keyUrl: 'https://github.com/settings/personal-access-tokens/new',
            secrets: [
                { name: 'GITHUB_PERSONAL_ACCESS_TOKEN', label: 'GitHub personal access token' },
            ],
            mcpServers: {
                github: {
                    url: 'https://api.githubcopilot.com/mcp/',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'playwright',
            title: 'Playwright',
            description: 'Browser actions and page tests',
            category: 'Browsers',
            author: 'Microsoft',
            version: '1.1.0',
            docs: 'https://github.com/microsoft/playwright-mcp',
            mcpServers: {
                playwright: {
                    command: 'npx',
                    args: ['-y', '@playwright/mcp@latest'],
                    cloudArgs: [
                        '-y',
                        '@playwright/mcp@latest',
                        '--headless',
                        '--browser',
                        'chromium',
                        '--executable-path',
                        '/usr/local/bin/chromium',
                        '--no-sandbox',
                    ],
                },
            },
        }),
        entry({
            name: 'puppeteer',
            title: 'Puppeteer',
            description: 'Headless browser and screenshots',
            category: 'Browsers',
            author: 'Model Context Protocol',
            version: '1.0.0',
            docs: 'https://www.npmjs.com/package/@modelcontextprotocol/server-puppeteer',
            mcpServers: {
                puppeteer: {
                    command: 'npx',
                    args: ['-y', '@modelcontextprotocol/server-puppeteer'],
                },
            },
        }),
        entry({
            name: 'context7',
            title: 'Context7',
            description: 'Current library and framework docs',
            category: 'Search & docs',
            author: 'Upstash',
            version: '1.0.0',
            docs: 'https://github.com/upstash/context7',
            keyUrl: 'https://context7.com/dashboard?tab=settings',
            secrets: [
                { name: 'CONTEXT7_API_KEY', label: 'Context7 API key (optional)', optional: true },
            ],
            mcpServers: { context7: { command: 'npx', args: ['-y', '@upstash/context7-mcp'] } },
        }),
        entry({
            name: 'brave-search',
            title: 'Brave Search',
            description: 'Web and local search',
            category: 'Search & docs',
            author: 'Brave',
            version: '1.1.0',
            docs: 'https://github.com/brave/brave-search-mcp-server',
            keyUrl: 'https://api-dashboard.search.brave.com/app/keys',
            secrets: [{ name: 'BRAVE_API_KEY', label: 'Brave Search API key' }],
            mcpServers: {
                'brave-search': { command: 'npx', args: ['-y', '@brave/brave-search-mcp-server'] },
            },
        }),
        entry({
            name: 'fetch',
            title: 'Fetch',
            description: 'Web pages as markdown',
            category: 'Search & docs',
            author: 'Model Context Protocol',
            version: '1.0.0',
            docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/fetch',
            mcpServers: { fetch: { command: 'uvx', args: ['mcp-server-fetch'] } },
        }),
        entry({
            name: 'postgres',
            title: 'PostgreSQL',
            description: 'Read-only queries and schema',
            category: 'Databases',
            author: 'Model Context Protocol',
            version: '1.1.0',
            docs: 'https://www.npmjs.com/package/@modelcontextprotocol/server-postgres',
            secrets: [{ name: 'POSTGRES_URL', label: 'Postgres connection string' }],
            defaultScope: 'project',
            mcpServers: {
                postgres: {
                    command: 'npx',
                    args: ['-y', '@modelcontextprotocol/server-postgres', '${POSTGRES_URL}'],
                },
            },
        }),
        entry({
            name: 'sqlite',
            title: 'SQLite',
            description: 'Query a local SQLite file',
            category: 'Databases',
            author: 'Model Context Protocol',
            version: '1.0.0',
            docs: 'https://github.com/modelcontextprotocol/servers-archived/tree/main/src/sqlite',
            defaultScope: 'project',
            mcpServers: {
                sqlite: { command: 'uvx', args: ['mcp-server-sqlite', '--db-path', './app.db'] },
            },
        }),
        entry({
            name: 'filesystem',
            title: 'Filesystem',
            description: 'Read and write allowed folders',
            category: 'Files & memory',
            author: 'Model Context Protocol',
            version: '1.0.0',
            docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem',
            defaultScope: 'project',
            mcpServers: {
                filesystem: {
                    command: 'npx',
                    args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
                },
            },
        }),
        entry({
            name: 'memory',
            title: 'Memory',
            description: 'A knowledge graph across sessions',
            category: 'Files & memory',
            author: 'Model Context Protocol',
            version: '1.0.0',
            docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/memory',
            mcpServers: {
                memory: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] },
            },
        }),
        entry({
            name: 'sequential-thinking',
            title: 'Sequential Thinking',
            description: 'Step-by-step problem solving',
            category: 'Files & memory',
            author: 'Model Context Protocol',
            version: '1.0.0',
            docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking',
            mcpServers: {
                'sequential-thinking': {
                    command: 'npx',
                    args: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
                },
            },
        }),
        entry({
            name: 'slack',
            title: 'Slack',
            description: 'Channels, messages and threads',
            category: 'Work & chat',
            author: 'Model Context Protocol',
            version: '1.0.0',
            docs: 'https://www.npmjs.com/package/@modelcontextprotocol/server-slack',
            keyUrl: 'https://api.slack.com/apps',
            secrets: [
                { name: 'SLACK_BOT_TOKEN', label: 'Slack bot token (xoxb)' },
                { name: 'SLACK_TEAM_ID', label: 'Slack workspace ID (T...)', setting: true },
                {
                    name: 'SLACK_CHANNEL_IDS',
                    label: 'Channel IDs, comma separated',
                    setting: true,
                    optional: true,
                },
            ],
            mcpServers: {
                slack: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-slack'] },
            },
        }),
        entry({
            name: 'linear',
            title: 'Linear',
            description: 'Issues, projects and cycles',
            category: 'Work & chat',
            author: 'Linear',
            version: '1.0.0',
            docs: 'https://linear.app/docs/mcp',
            keyUrl: 'https://linear.app/settings/account/security',
            secrets: [{ name: 'LINEAR_API_KEY', label: 'Linear personal API key' }],
            mcpServers: {
                linear: {
                    url: 'https://mcp.linear.app/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${LINEAR_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'stripe',
            title: 'Stripe',
            description: 'Payments, customers and billing',
            category: 'Payments',
            author: 'Stripe',
            version: '1.0.0',
            docs: 'https://docs.stripe.com/mcp',
            keyUrl: 'https://dashboard.stripe.com/apikeys',
            secrets: [{ name: 'STRIPE_API_KEY', label: 'Stripe agent API key' }],
            mcpServers: {
                stripe: {
                    url: 'https://mcp.stripe.com',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${STRIPE_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'supabase',
            title: 'Supabase',
            description: 'Database, auth and storage',
            category: 'Databases',
            author: 'Supabase',
            version: '1.0.0',
            docs: 'https://supabase.com/docs/guides/getting-started/mcp',
            keyUrl: 'https://supabase.com/dashboard/account/tokens',
            secrets: [
                { name: 'SUPABASE_ACCESS_TOKEN', label: 'Supabase personal access token' },
                { name: 'SUPABASE_PROJECT_REF', label: 'Supabase project ref', setting: true },
            ],
            mcpServers: {
                supabase: {
                    url: 'https://mcp.supabase.com/mcp?project_ref=${SUPABASE_PROJECT_REF}&read_only=true',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${SUPABASE_ACCESS_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'datadog',
            title: 'Datadog',
            description: 'Logs, metrics and monitors',
            category: 'Monitoring',
            author: 'Datadog',
            version: '1.0.0',
            docs: 'https://docs.datadoghq.com/bits_ai/mcp_server/setup/',
            keyUrl: 'https://docs.datadoghq.com/account_management/personal-access-tokens/',
            secrets: [
                { name: 'DATADOG_ACCESS_TOKEN', label: 'Datadog personal access token' },
                { name: 'DD_SITE', label: 'Datadog site, e.g. datadoghq.com', setting: true },
            ],
            mcpServers: {
                datadog: {
                    url: 'https://mcp.${DD_SITE}/v1/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${DATADOG_ACCESS_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'cloudflare',
            title: 'Cloudflare',
            description: 'Workers, DNS and docs',
            category: 'Cloud & deploys',
            author: 'Cloudflare',
            version: '1.0.0',
            docs: 'https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/',
            keyUrl: 'https://dash.cloudflare.com/profile/api-tokens',
            secrets: [{ name: 'CLOUDFLARE_API_TOKEN', label: 'Cloudflare API token' }],
            mcpServers: {
                cloudflare: {
                    url: 'https://mcp.cloudflare.com/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${CLOUDFLARE_API_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'aws',
            title: 'AWS',
            description: 'AWS API calls and docs',
            category: 'Cloud & deploys',
            author: 'AWS Labs',
            version: '1.0.0',
            docs: 'https://awslabs.github.io/mcp/servers/aws-api-mcp-server',
            keyUrl: 'https://console.aws.amazon.com/iam/home#/security_credentials',
            secrets: [
                { name: 'AWS_ACCESS_KEY_ID', label: 'AWS access key ID' },
                { name: 'AWS_SECRET_ACCESS_KEY', label: 'AWS secret access key' },
                {
                    name: 'AWS_REGION',
                    label: 'AWS region, e.g. us-east-1',
                    setting: true,
                    optional: true,
                },
                {
                    name: 'AWS_SESSION_TOKEN',
                    label: 'AWS session token (temporary creds)',
                    optional: true,
                },
            ],
            mcpServers: { aws: { command: 'uvx', args: ['awslabs.aws-api-mcp-server@latest'] } },
        }),
        entry({
            name: 'azure',
            title: 'Azure',
            description: 'Azure resources and services',
            category: 'Cloud & deploys',
            author: 'Microsoft',
            version: '1.0.0',
            docs: 'https://github.com/microsoft/mcp/blob/main/docs/Authentication.md',
            secrets: [
                { name: 'AZURE_TENANT_ID', label: 'Entra tenant ID', setting: true },
                { name: 'AZURE_CLIENT_ID', label: 'Service principal app ID', setting: true },
                { name: 'AZURE_CLIENT_SECRET', label: 'Service principal client secret' },
            ],
            mcpServers: {
                azure: { command: 'npx', args: ['-y', '@azure/mcp@latest', 'server', 'start'] },
            },
        }),
        entry({
            name: 'neon',
            title: 'Neon',
            description: 'Serverless Postgres branches',
            category: 'Databases',
            author: 'Neon',
            version: '1.0.0',
            docs: 'https://neon.com/docs/ai/neon-mcp-server',
            keyUrl: 'https://neon.com/docs/manage/api-keys#creating-api-keys',
            secrets: [{ name: 'NEON_API_KEY', label: 'Neon API key' }],
            mcpServers: {
                neon: {
                    url: 'https://mcp.neon.tech/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${NEON_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'mongodb',
            title: 'MongoDB',
            description: 'Documents, collections and Atlas',
            category: 'Databases',
            author: 'MongoDB',
            version: '1.0.0',
            docs: 'https://github.com/mongodb-js/mongodb-mcp-server',
            keyUrl: 'https://cloud.mongodb.com',
            secrets: [
                {
                    name: 'MDB_MCP_CONNECTION_STRING',
                    label: 'MongoDB connection string',
                    optional: true,
                },
                {
                    name: 'MDB_MCP_API_CLIENT_ID',
                    label: 'Atlas service account client ID',
                    optional: true,
                },
                {
                    name: 'MDB_MCP_API_CLIENT_SECRET',
                    label: 'Atlas service account secret',
                    optional: true,
                },
            ],
            mcpServers: {
                mongodb: {
                    command: 'npx',
                    args: ['-y', 'mongodb-mcp-server@latest', '--readOnly'],
                },
            },
        }),
        entry({
            name: 'redis',
            title: 'Redis',
            description: 'Keys, streams and server stats',
            category: 'Databases',
            author: 'Redis',
            version: '1.0.0',
            docs: 'https://github.com/redis/mcp-redis',
            secrets: [{ name: 'REDIS_URL', label: 'Redis connection URL' }],
            mcpServers: {
                redis: {
                    command: 'uvx',
                    args: [
                        '--from',
                        'redis-mcp-server@latest',
                        'redis-mcp-server',
                        '--url',
                        '${REDIS_URL}',
                    ],
                },
            },
        }),
        entry({
            name: 'planetscale',
            title: 'PlanetScale',
            description: 'MySQL and Postgres databases',
            category: 'Databases',
            author: 'PlanetScale',
            version: '1.0.0',
            docs: 'https://planetscale.com/docs/connect/mcp/service-tokens',
            keyUrl: 'https://planetscale.com/docs/connect/mcp/service-tokens',
            secrets: [
                { name: 'PLANETSCALE_API_TOKEN', label: 'PlanetScale service token (pscale_tkn_)' },
            ],
            mcpServers: {
                planetscale: {
                    url: 'https://mcp.pscale.dev/mcp/planetscale',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${PLANETSCALE_API_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'clickhouse',
            title: 'ClickHouse',
            description: 'Analytical SQL queries',
            category: 'Databases',
            author: 'ClickHouse',
            version: '1.0.0',
            docs: 'https://github.com/ClickHouse/mcp-clickhouse',
            secrets: [
                { name: 'CLICKHOUSE_HOST', label: 'ClickHouse host', setting: true },
                { name: 'CLICKHOUSE_USER', label: 'ClickHouse user', setting: true },
                { name: 'CLICKHOUSE_PASSWORD', label: 'ClickHouse password' },
                {
                    name: 'CLICKHOUSE_PORT',
                    label: 'HTTP port (8443 or 8123)',
                    setting: true,
                    optional: true,
                },
                {
                    name: 'CLICKHOUSE_SECURE',
                    label: 'Use TLS (true/false)',
                    setting: true,
                    optional: true,
                },
            ],
            mcpServers: {
                clickhouse: {
                    command: 'uv',
                    args: ['run', '--with', 'mcp-clickhouse', '--python', '3.12', 'mcp-clickhouse'],
                },
            },
        }),
        entry({
            name: 'upstash',
            title: 'Upstash',
            description: 'Redis and QStash',
            category: 'Databases',
            author: 'Upstash',
            version: '1.0.0',
            docs: 'https://github.com/upstash/mcp-server',
            keyUrl: 'https://console.upstash.com/account/api',
            secrets: [
                { name: 'UPSTASH_EMAIL', label: 'Upstash account email', setting: true },
                { name: 'UPSTASH_API_KEY', label: 'Management API key' },
            ],
            mcpServers: {
                upstash: {
                    command: 'npx',
                    args: [
                        '-y',
                        '@upstash/mcp-server@latest',
                        '--email',
                        '${UPSTASH_EMAIL}',
                        '--api-key',
                        '${UPSTASH_API_KEY}',
                    ],
                },
            },
        }),
        entry({
            name: 'qdrant',
            title: 'Qdrant',
            description: 'Vector search and memory',
            category: 'Databases',
            author: 'Qdrant',
            version: '1.0.0',
            docs: 'https://github.com/qdrant/mcp-server-qdrant',
            keyUrl: 'https://cloud.qdrant.io',
            secrets: [
                { name: 'QDRANT_URL', label: 'Qdrant server URL with port', setting: true },
                { name: 'QDRANT_API_KEY', label: 'Qdrant API key', optional: true },
                {
                    name: 'QDRANT_COLLECTION_NAME',
                    label: 'Default collection name',
                    setting: true,
                    optional: true,
                },
            ],
            mcpServers: {
                qdrant: {
                    command: 'uvx',
                    args: ['mcp-server-qdrant'],
                    env: { COLLECTION_NAME: '${QDRANT_COLLECTION_NAME}' },
                },
            },
        }),
        entry({
            name: 'convex',
            title: 'Convex',
            description: 'Tables, functions and logs',
            category: 'Databases',
            author: 'Convex',
            version: '1.0.0',
            docs: 'https://docs.convex.dev/ai/convex-mcp-server',
            keyUrl: 'https://dashboard.convex.dev',
            secrets: [{ name: 'CONVEX_DEPLOY_KEY', label: 'Convex deployment deploy key' }],
            mcpServers: {
                convex: { command: 'npx', args: ['-y', 'convex@latest', 'mcp', 'start'] },
            },
        }),
        entry({
            name: 'posthog',
            title: 'PostHog',
            description: 'Product analytics and flags',
            category: 'Monitoring',
            author: 'PostHog',
            version: '1.0.0',
            docs: 'https://posthog.com/docs/model-context-protocol/faq',
            keyUrl: 'https://app.posthog.com/settings/user-api-keys?preset=mcp_server',
            secrets: [{ name: 'POSTHOG_API_KEY', label: 'PostHog personal API key' }],
            mcpServers: {
                posthog: {
                    url: 'https://mcp.posthog.com/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${POSTHOG_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'grafana',
            title: 'Grafana',
            description: 'Dashboards, alerts and queries',
            category: 'Monitoring',
            author: 'Grafana Labs',
            version: '1.0.0',
            docs: 'https://github.com/grafana/mcp-grafana',
            secrets: [
                { name: 'GRAFANA_URL', label: 'Grafana instance URL', setting: true },
                { name: 'GRAFANA_SERVICE_ACCOUNT_TOKEN', label: 'Grafana service account token' },
            ],
            mcpServers: { grafana: { command: 'uvx', args: ['mcp-grafana'] } },
        }),
        entry({
            name: 'buildkite',
            title: 'Buildkite',
            description: 'Pipelines, builds and logs',
            category: 'Code & CI',
            author: 'Buildkite',
            version: '1.0.0',
            docs: 'https://buildkite.com/docs/apis/mcp-server',
            keyUrl: 'https://buildkite.com/user/api-access-tokens',
            secrets: [{ name: 'BUILDKITE_API_TOKEN', label: 'Buildkite API access token' }],
            mcpServers: {
                buildkite: {
                    url: 'https://mcp.buildkite.com/direct',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${BUILDKITE_API_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'terraform',
            title: 'Terraform',
            description: 'Registry, modules and runs',
            category: 'Cloud & deploys',
            author: 'HashiCorp',
            version: '1.0.0',
            docs: 'https://github.com/hashicorp/terraform-mcp-server',
            keyUrl: 'https://app.terraform.io/app/settings/tokens',
            secrets: [{ name: 'TFE_TOKEN', label: 'HCP Terraform API token' }],
            mcpServers: {
                terraform: {
                    url: 'https://mcp.terraform.io/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${TFE_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'pulumi',
            title: 'Pulumi',
            description: 'Stacks and cloud resources',
            category: 'Cloud & deploys',
            author: 'Pulumi',
            version: '1.0.0',
            docs: 'https://www.pulumi.com/docs/iac/guides/ai-integration/mcp-server/',
            keyUrl: 'https://app.pulumi.com/account/tokens',
            secrets: [
                { name: 'PULUMI_ACCESS_TOKEN', label: 'Pulumi access token' },
                {
                    name: 'PULUMI_ORG',
                    label: 'Pulumi organization name',
                    setting: true,
                    optional: true,
                },
            ],
            mcpServers: {
                pulumi: {
                    url: 'https://mcp.ai.pulumi.com/mcp',
                    transport: 'http',
                    headers: {
                        Authorization: 'Bearer ${PULUMI_ACCESS_TOKEN}',
                        'X-Pulumi-Org': '${PULUMI_ORG}',
                    },
                },
            },
        }),
        entry({
            name: 'netlify',
            title: 'Netlify',
            description: 'Deploys, sites and forms',
            category: 'Cloud & deploys',
            author: 'Netlify',
            version: '1.0.0',
            docs: 'https://github.com/netlify/netlify-mcp',
            keyUrl: 'https://app.netlify.com/user/applications#personal-access-tokens',
            secrets: [
                { name: 'NETLIFY_PERSONAL_ACCESS_TOKEN', label: 'Netlify personal access token' },
            ],
            mcpServers: { netlify: { command: 'npx', args: ['-y', '@netlify/mcp'] } },
        }),
        entry({
            name: 'render',
            title: 'Render',
            description: 'Services, deploys and logs',
            category: 'Cloud & deploys',
            author: 'Render',
            version: '1.0.0',
            docs: 'https://render.com/docs/mcp-server',
            keyUrl: 'https://dashboard.render.com/u/settings?add-api-key',
            secrets: [{ name: 'RENDER_API_KEY', label: 'Render API key' }],
            mcpServers: {
                render: {
                    url: 'https://mcp.render.com/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${RENDER_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'chrome-devtools',
            title: 'Chrome DevTools',
            description: 'Debug and profile pages',
            category: 'Browsers',
            author: 'Google (Chrome DevTools)',
            version: '1.0.0',
            docs: 'https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/configuration.md',
            mcpServers: {
                'chrome-devtools': {
                    command: 'npx',
                    args: ['-y', 'chrome-devtools-mcp@latest'],
                    cloudArgs: [
                        '-y',
                        'chrome-devtools-mcp@latest',
                        '--headless',
                        '--isolated',
                        '--executablePath=/usr/local/bin/chromium',
                        '--chromeArg=--no-sandbox',
                    ],
                },
            },
        }),
        entry({
            name: 'firecrawl',
            title: 'Firecrawl',
            description: 'Scrape, crawl and search the web',
            category: 'Search & docs',
            author: 'Firecrawl',
            version: '1.0.0',
            docs: 'https://docs.firecrawl.dev/mcp-server/keyless',
            keyUrl: 'https://www.firecrawl.dev/app/api-keys',
            secrets: [{ name: 'FIRECRAWL_API_KEY', label: 'Firecrawl API key' }],
            mcpServers: {
                firecrawl: {
                    url: 'https://mcp.firecrawl.dev/v2/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${FIRECRAWL_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'exa',
            title: 'Exa',
            description: 'Web search and page content',
            category: 'Search & docs',
            author: 'Exa',
            version: '1.0.0',
            docs: 'https://docs.exa.ai/reference/exa-mcp',
            keyUrl: 'https://dashboard.exa.ai/api-keys',
            secrets: [{ name: 'EXA_API_KEY', label: 'Exa API key' }],
            mcpServers: {
                exa: {
                    url: 'https://mcp.exa.ai/mcp',
                    transport: 'http',
                    headers: { 'x-api-key': '${EXA_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'tavily',
            title: 'Tavily',
            description: 'Web search and extraction',
            category: 'Search & docs',
            author: 'Tavily',
            version: '1.0.0',
            docs: 'https://docs.tavily.com/documentation/mcp',
            keyUrl: 'https://app.tavily.com',
            secrets: [{ name: 'TAVILY_API_KEY', label: 'Tavily API key' }],
            mcpServers: { tavily: { command: 'npx', args: ['-y', 'tavily-mcp@latest'] } },
        }),
        entry({
            name: 'perplexity',
            title: 'Perplexity',
            description: 'Web search and research',
            category: 'Search & docs',
            author: 'Perplexity',
            version: '1.0.0',
            docs: 'https://docs.perplexity.ai/guides/mcp-server',
            keyUrl: 'https://console.perplexity.ai/project/keys',
            secrets: [{ name: 'PERPLEXITY_API_KEY', label: 'Perplexity API key' }],
            mcpServers: {
                perplexity: {
                    url: 'https://api.perplexity.ai/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${PERPLEXITY_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'hugging-face',
            title: 'Hugging Face',
            description: 'Models, datasets and Spaces',
            category: 'AI & data',
            author: 'Hugging Face',
            version: '1.0.0',
            docs: 'https://github.com/huggingface/hf-mcp-server',
            keyUrl: 'https://huggingface.co/settings/tokens',
            secrets: [{ name: 'HF_TOKEN', label: 'Hugging Face access token' }],
            mcpServers: {
                'hugging-face': {
                    url: 'https://huggingface.co/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${HF_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'intercom',
            title: 'Intercom',
            description: 'Conversations and contacts',
            category: 'Work & chat',
            author: 'Intercom',
            version: '1.0.0',
            docs: 'https://developers.intercom.com/docs/guides/mcp',
            keyUrl: 'https://app.intercom.com/a/apps/_/developer-hub',
            secrets: [{ name: 'INTERCOM_ACCESS_TOKEN', label: 'Intercom access token' }],
            mcpServers: {
                intercom: {
                    url: 'https://mcp.intercom.com/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${INTERCOM_ACCESS_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'shopify',
            title: 'Shopify',
            description: 'Shopify dev docs and APIs',
            category: 'Payments',
            author: 'Shopify',
            version: '1.0.0',
            docs: 'https://shopify.dev/docs/apps/build/devmcp',
            mcpServers: { shopify: { command: 'npx', args: ['-y', '@shopify/dev-mcp@latest'] } },
        }),
        entry({
            name: 'paypal',
            title: 'PayPal',
            description: 'Orders, invoices and payments',
            category: 'Payments',
            author: 'PayPal',
            version: '1.0.0',
            docs: 'https://developer.paypal.com/tools/mcp-server/',
            keyUrl: 'https://developer.paypal.com/dashboard/applications',
            secrets: [
                { name: 'PAYPAL_ACCESS_TOKEN', label: 'PayPal REST access token' },
                { name: 'PAYPAL_ENVIRONMENT', label: 'SANDBOX or PRODUCTION', setting: true },
            ],
            mcpServers: { paypal: { command: 'npx', args: ['-y', '@paypal/mcp', '--tools=all'] } },
        }),
        entry({
            name: 'resend',
            title: 'Resend',
            description: 'Send and manage email',
            category: 'Content & email',
            author: 'Resend',
            version: '1.0.0',
            docs: 'https://resend.com/docs/knowledge-base/mcp-server',
            keyUrl: 'https://resend.com/api-keys',
            secrets: [{ name: 'RESEND_API_KEY', label: 'Resend API key' }],
            mcpServers: {
                resend: {
                    url: 'https://mcp.resend.com/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${RESEND_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'sanity',
            title: 'Sanity',
            description: 'Content, schemas and queries',
            category: 'Content & email',
            author: 'Sanity',
            version: '1.0.0',
            docs: 'https://www.sanity.io/docs/compute-and-ai/mcp-server',
            keyUrl: 'https://www.sanity.io/manage',
            secrets: [{ name: 'SANITY_API_TOKEN', label: 'Sanity API or personal token' }],
            mcpServers: {
                sanity: {
                    url: 'https://mcp.sanity.io',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${SANITY_API_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'digitalocean',
            title: 'DigitalOcean',
            description: 'Apps, droplets and databases',
            category: 'Cloud & deploys',
            author: 'DigitalOcean',
            version: '1.0.0',
            docs: 'https://github.com/digitalocean-labs/mcp-digitalocean',
            keyUrl: 'https://cloud.digitalocean.com/account/api/tokens',
            secrets: [
                { name: 'DIGITALOCEAN_API_TOKEN', label: 'DigitalOcean personal access token' },
            ],
            mcpServers: {
                digitalocean: {
                    url: 'https://mcp.digitalocean.com/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${DIGITALOCEAN_API_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'cockroachdb',
            title: 'CockroachDB',
            description: 'Clusters, schemas and SQL',
            category: 'Databases',
            author: 'Cockroach Labs',
            version: '1.0.0',
            docs: 'https://docs.cockroachlabs.com/docs/cockroachcloud/connect-to-the-cockroachdb-cloud-mcp-server',
            keyUrl: 'https://cockroachlabs.cloud',
            secrets: [
                { name: 'COCKROACHDB_API_KEY', label: 'Service account API key' },
                {
                    name: 'COCKROACHDB_CLUSTER_ID',
                    label: 'Cluster ID to scope to',
                    setting: true,
                    optional: true,
                },
            ],
            mcpServers: {
                cockroachdb: {
                    url: 'https://cockroachlabs.cloud/mcp',
                    transport: 'http',
                    headers: {
                        Authorization: 'Bearer ${COCKROACHDB_API_KEY}',
                        'mcp-cluster-id': '${COCKROACHDB_CLUSTER_ID}',
                    },
                },
            },
        }),
        entry({
            name: 'neo4j',
            title: 'Neo4j',
            description: 'Cypher graph queries',
            category: 'Databases',
            author: 'Neo4j (Labs, neo4j-contrib)',
            version: '1.0.0',
            docs: 'https://github.com/neo4j-contrib/mcp-neo4j/tree/main/servers/mcp-neo4j-cypher',
            secrets: [
                { name: 'NEO4J_URI', label: 'Neo4j bolt or neo4j+s URI', setting: true },
                { name: 'NEO4J_USERNAME', label: 'Neo4j username', setting: true },
                { name: 'NEO4J_PASSWORD', label: 'Neo4j password' },
                {
                    name: 'NEO4J_DATABASE',
                    label: 'Database name, default neo4j',
                    setting: true,
                    optional: true,
                },
                {
                    name: 'NEO4J_READ_ONLY',
                    label: 'true for read-only queries',
                    setting: true,
                    optional: true,
                },
            ],
            mcpServers: {
                neo4j: { command: 'uvx', args: ['mcp-neo4j-cypher', '--transport', 'stdio'] },
            },
        }),
        entry({
            name: 'influxdb',
            title: 'InfluxDB',
            description: 'Time series queries',
            category: 'Databases',
            author: 'InfluxData',
            version: '1.0.0',
            docs: 'https://github.com/influxdata/influxdb3_mcp_server',
            secrets: [
                { name: 'INFLUX_DB_INSTANCE_URL', label: 'InfluxDB 3 instance URL', setting: true },
                { name: 'INFLUX_DB_TOKEN', label: 'InfluxDB database token' },
                {
                    name: 'INFLUX_DB_PRODUCT_TYPE',
                    label: 'core, enterprise, cloud-serverless, cloud-dedicated, clustered',
                    setting: true,
                },
                {
                    name: 'INFLUX_DB_CLUSTER_ID',
                    label: 'Cloud Dedicated cluster ID',
                    setting: true,
                    optional: true,
                },
                {
                    name: 'INFLUX_DB_ACCOUNT_ID',
                    label: 'Cloud Dedicated account ID',
                    setting: true,
                    optional: true,
                },
                {
                    name: 'INFLUX_DB_MANAGEMENT_TOKEN',
                    label: 'Management token (Dedicated/Clustered)',
                    optional: true,
                },
            ],
            mcpServers: {
                influxdb: { command: 'npx', args: ['-y', '@influxdata/influxdb3-mcp-server'] },
            },
        }),
        entry({
            name: 'appwrite',
            title: 'Appwrite',
            description: 'Databases, users and storage',
            category: 'Cloud & deploys',
            author: 'Appwrite',
            version: '1.0.0',
            docs: 'https://appwrite.io/docs/advanced/self-hosting/mcp',
            keyUrl: 'https://cloud.appwrite.io/console',
            secrets: [
                {
                    name: 'APPWRITE_ENDPOINT',
                    label: 'Appwrite API endpoint URL (/v1)',
                    setting: true,
                },
                { name: 'APPWRITE_PROJECT_ID', label: 'Appwrite project ID', setting: true },
                { name: 'APPWRITE_API_KEY', label: 'Appwrite project API key' },
            ],
            mcpServers: { appwrite: { command: 'uvx', args: ['mcp-server-appwrite'] } },
        }),
        entry({
            name: 'new-relic',
            title: 'New Relic',
            description: 'NRQL telemetry and alerts',
            category: 'Monitoring',
            author: 'New Relic',
            version: '1.0.0',
            docs: 'https://docs.newrelic.com/docs/agentic-ai/mcp/setup/',
            keyUrl: 'https://one.newrelic.com/api-keys',
            secrets: [{ name: 'NEW_RELIC_API_KEY', label: 'New Relic user API key' }],
            mcpServers: {
                'new-relic': {
                    url: 'https://mcp.newrelic.com/mcp/',
                    transport: 'http',
                    headers: { 'api-key': '${NEW_RELIC_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'dynatrace',
            title: 'Dynatrace',
            description: 'Logs, problems and DQL',
            category: 'Monitoring',
            author: 'Dynatrace',
            version: '1.0.0',
            docs: 'https://docs.dynatrace.com/docs/shortlink/dynatrace-mcp-server',
            secrets: [
                {
                    name: 'DYNATRACE_ENV_HOST',
                    label: 'Environment host, e.g. abc12345.apps.dynatrace.com',
                    setting: true,
                },
                { name: 'DYNATRACE_PLATFORM_TOKEN', label: 'Dynatrace platform token' },
            ],
            mcpServers: {
                dynatrace: {
                    url: 'https://${DYNATRACE_ENV_HOST}/platform-reserved/mcp-gateway/v0.1/servers/dynatrace-mcp/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${DYNATRACE_PLATFORM_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'better-stack',
            title: 'Better Stack',
            description: 'Uptime, logs and incidents',
            category: 'Monitoring',
            author: 'Better Stack',
            version: '1.0.0',
            docs: 'https://betterstack.com/docs/getting-started/integrations/mcp/',
            secrets: [{ name: 'BETTERSTACK_API_TOKEN', label: 'Better Stack API token' }],
            mcpServers: {
                'better-stack': {
                    url: 'https://mcp.betterstack.com',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${BETTERSTACK_API_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'rollbar',
            title: 'Rollbar',
            description: 'Errors and deploys',
            category: 'Monitoring',
            author: 'Rollbar',
            version: '1.0.0',
            docs: 'https://github.com/rollbar/rollbar-mcp-server',
            secrets: [{ name: 'ROLLBAR_ACCESS_TOKEN', label: 'Rollbar project access token' }],
            mcpServers: { rollbar: { command: 'npx', args: ['-y', '@rollbar/mcp-server@latest'] } },
        }),
        entry({
            name: 'postman',
            title: 'Postman',
            description: 'Collections, APIs and tests',
            category: 'Code & CI',
            author: 'Postman',
            version: '1.0.0',
            docs: 'https://github.com/postmanlabs/postman-mcp-server',
            keyUrl: 'https://postman.postman.co/settings/me/api-keys',
            secrets: [{ name: 'POSTMAN_API_KEY', label: 'Postman API key' }],
            mcpServers: {
                postman: {
                    url: 'https://mcp.postman.com/minimal',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${POSTMAN_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'argo-cd',
            title: 'Argo CD',
            description: 'Applications and syncs',
            category: 'Cloud & deploys',
            author: 'Argo Project Labs',
            version: '1.0.0',
            docs: 'https://github.com/argoproj-labs/mcp-for-argocd',
            secrets: [
                { name: 'ARGOCD_BASE_URL', label: 'Argo CD server URL', setting: true },
                { name: 'ARGOCD_API_TOKEN', label: 'Argo CD API token' },
            ],
            mcpServers: {
                'argo-cd': { command: 'npx', args: ['-y', 'argocd-mcp@latest', 'stdio'] },
            },
        }),
        entry({
            name: 'wandb',
            title: 'Weights & Biases',
            description: 'Runs, metrics and reports',
            category: 'AI & data',
            author: 'Weights & Biases (CoreWeave)',
            version: '1.0.0',
            docs: 'https://docs.coreweave.com/platform/mcp-server',
            keyUrl: 'https://wandb.ai/authorize',
            secrets: [{ name: 'WANDB_API_KEY', label: 'W&B API key' }],
            mcpServers: {
                wandb: {
                    url: 'https://mcp.withwandb.com/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${WANDB_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'replicate',
            title: 'Replicate',
            description: 'Run AI models',
            category: 'AI & data',
            author: 'Replicate',
            version: '1.0.0',
            docs: 'https://replicate.com/docs/reference/mcp',
            keyUrl: 'https://replicate.com/account/api-tokens',
            secrets: [{ name: 'REPLICATE_API_TOKEN', label: 'Replicate API token' }],
            mcpServers: { replicate: { command: 'npx', args: ['-y', 'replicate-mcp'] } },
        }),
        entry({
            name: 'adyen',
            title: 'Adyen',
            description: 'Payments and payment links',
            category: 'Payments',
            author: 'Adyen',
            version: '1.0.0',
            docs: 'https://github.com/Adyen/adyen-mcp',
            keyUrl: 'https://ca-test.adyen.com/',
            secrets: [{ name: 'ADYEN_API_KEY', label: 'Adyen API key (test)' }],
            mcpServers: { adyen: { command: 'npx', args: ['-y', '@adyen/mcp', '--env=TEST'] } },
        }),
        entry({
            name: 'mailgun',
            title: 'Mailgun',
            description: 'Send email and stats',
            category: 'Content & email',
            author: 'Mailgun',
            version: '1.0.0',
            docs: 'https://github.com/mailgun/mailgun-mcp-server',
            keyUrl: 'https://app.mailgun.com/settings/api_security',
            secrets: [
                { name: 'MAILGUN_API_KEY', label: 'Mailgun API key' },
                {
                    name: 'MAILGUN_API_REGION',
                    label: 'Region: us or eu',
                    setting: true,
                    optional: true,
                },
            ],
            mcpServers: { mailgun: { command: 'npx', args: ['-y', '@mailgun/mcp-server'] } },
        }),
        entry({
            name: 'contentful',
            title: 'Contentful',
            description: 'Entries, assets and content types',
            category: 'Content & email',
            author: 'Contentful',
            version: '1.0.0',
            docs: 'https://github.com/contentful/contentful-mcp-server',
            keyUrl: 'https://app.contentful.com/account/profile/cma_tokens',
            secrets: [
                {
                    name: 'CONTENTFUL_MANAGEMENT_ACCESS_TOKEN',
                    label: 'Contentful management (CMA) token',
                },
                { name: 'CONTENTFUL_SPACE_ID', label: 'Contentful space ID', setting: true },
                {
                    name: 'CONTENTFUL_ENVIRONMENT_ID',
                    label: 'Environment, default master',
                    setting: true,
                    optional: true,
                },
                {
                    name: 'CONTENTFUL_HOST',
                    label: 'API host, default api.contentful.com',
                    setting: true,
                    optional: true,
                },
            ],
            mcpServers: {
                contentful: {
                    command: 'npx',
                    args: ['-y', '@contentful/mcp-server'],
                    env: {
                        SPACE_ID: '${CONTENTFUL_SPACE_ID}',
                        ENVIRONMENT_ID: '${CONTENTFUL_ENVIRONMENT_ID}',
                    },
                },
            },
        }),
        entry({
            name: 'cloudinary',
            title: 'Cloudinary',
            description: 'Images, video and assets',
            category: 'Content & email',
            author: 'Cloudinary',
            version: '1.0.0',
            docs: 'https://cloudinary.com/documentation/cloudinary_llm_mcp',
            keyUrl: 'https://console.cloudinary.com/settings/api-keys',
            secrets: [
                { name: 'CLOUDINARY_CLOUD_NAME', label: 'Cloudinary cloud name', setting: true },
                { name: 'CLOUDINARY_API_KEY', label: 'Cloudinary API key' },
                { name: 'CLOUDINARY_API_SECRET', label: 'Cloudinary API secret' },
            ],
            mcpServers: {
                cloudinary: {
                    command: 'npx',
                    args: [
                        '-y',
                        '--package',
                        '@cloudinary/asset-management-mcp',
                        '--',
                        'mcp',
                        'start',
                    ],
                },
            },
        }),
        entry({
            name: 'google-maps',
            title: 'Google Maps',
            description: 'Places, routes and geocoding',
            category: 'AI & data',
            author: 'Google',
            version: '1.0.0',
            docs: 'https://developers.google.com/maps/ai/grounding-lite',
            keyUrl: 'https://console.cloud.google.com/google/maps-apis/credentials',
            secrets: [{ name: 'GOOGLE_MAPS_API_KEY', label: 'Google Maps Platform API key' }],
            mcpServers: {
                'google-maps': {
                    url: 'https://mapstools.googleapis.com/mcp',
                    transport: 'http',
                    headers: { 'X-Goog-Api-Key': '${GOOGLE_MAPS_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'axiom',
            title: 'Axiom',
            description: 'Logs, traces and APL queries',
            category: 'Monitoring',
            author: 'Axiom',
            version: '1.0.0',
            docs: 'https://axiom.co/docs/console/intelligence/mcp-server',
            keyUrl: 'https://axiom.co/docs/reference/tokens',
            secrets: [
                { name: 'AXIOM_TOKEN', label: 'Axiom API or personal token' },
                { name: 'AXIOM_ORG_ID', label: 'Axiom organization ID', setting: true },
            ],
            mcpServers: {
                axiom: {
                    url: 'https://mcp.axiom.co/mcp',
                    transport: 'http',
                    headers: {
                        Authorization: 'Bearer ${AXIOM_TOKEN}',
                        'x-axiom-org-id': '${AXIOM_ORG_ID}',
                    },
                },
            },
        }),
        entry({
            name: 'chronosphere',
            title: 'Chronosphere',
            description: 'Metrics, logs and traces',
            category: 'Monitoring',
            author: 'Chronosphere (Palo Alto Networks)',
            version: '1.0.0',
            docs: 'https://docs-xcor.paloaltonetworks.com/integrate/mcp-server/authenticate',
            secrets: [
                { name: 'CHRONOSPHERE_TENANT', label: 'Chronosphere tenant name', setting: true },
                { name: 'CHRONOSPHERE_API_TOKEN', label: 'Chronosphere API token' },
            ],
            mcpServers: {
                chronosphere: {
                    url: 'https://${CHRONOSPHERE_TENANT}.chronosphere.io/api/mcp/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${CHRONOSPHERE_API_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'corridor',
            title: 'Corridor',
            description: 'Code security guardrails',
            category: 'Code & CI',
            author: 'Corridor',
            version: '1.0.0',
            docs: 'https://docs.corridor.dev/ide-setup/custom-mcp-servers.md',
            keyUrl: 'https://app.corridor.dev/settings',
            secrets: [{ name: 'CORRIDOR_API_TOKEN', label: 'Corridor API token' }],
            mcpServers: {
                corridor: {
                    url: 'https://app.corridor.dev/api/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${CORRIDOR_API_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'dbt',
            title: 'dbt',
            description: 'Models, jobs and semantic layer',
            category: 'AI & data',
            author: 'dbt Labs',
            version: '1.0.0',
            docs: 'https://docs.getdbt.com/docs/dbt-ai/setup-remote-mcp',
            keyUrl: 'https://docs.getdbt.com/docs/dbt-apis/user-tokens',
            secrets: [
                {
                    name: 'DBT_HOST',
                    label: 'dbt platform host, e.g. cloud.getdbt.com',
                    setting: true,
                },
                { name: 'DBT_TOKEN', label: 'dbt personal or service token' },
                {
                    name: 'DBT_PROD_ENV_ID',
                    label: 'Production environment ID (number)',
                    setting: true,
                },
            ],
            mcpServers: {
                dbt: {
                    url: 'https://${DBT_HOST}/api/ai/v1/mcp/',
                    transport: 'http',
                    headers: {
                        Authorization: 'Token ${DBT_TOKEN}',
                        'x-dbt-prod-environment-id': '${DBT_PROD_ENV_ID}',
                    },
                },
            },
        }),
        entry({
            name: 'elastic',
            title: 'Elastic',
            description: 'Kibana search and analytics',
            category: 'Monitoring',
            author: 'Elastic',
            version: '1.0.0',
            docs: 'https://www.elastic.co/docs/explore-analyze/ai-features/agent-builder/mcp-server',
            keyUrl: 'https://www.elastic.co/docs/explore-analyze/ai-features/agent-builder/api-keys',
            secrets: [
                { name: 'KIBANA_URL', label: 'Kibana URL with https://', setting: true },
                { name: 'ELASTIC_API_KEY', label: 'Elastic API key (encoded)' },
            ],
            mcpServers: {
                elastic: {
                    url: '${KIBANA_URL}/api/agent_builder/mcp',
                    transport: 'http',
                    headers: { Authorization: 'ApiKey ${ELASTIC_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'heroku',
            title: 'Heroku',
            description: 'Apps, dynos and logs',
            category: 'Cloud & deploys',
            author: 'Heroku (Salesforce)',
            version: '1.0.0',
            docs: 'https://github.com/heroku/heroku-mcp-server',
            keyUrl: 'https://dashboard.heroku.com/account/applications',
            secrets: [{ name: 'HEROKU_API_KEY', label: 'Heroku authorization token' }],
            mcpServers: { heroku: { command: 'npx', args: ['-y', '@heroku/mcp-server'] } },
        }),
        entry({
            name: 'hubspot',
            title: 'HubSpot',
            description: 'CRM records, notes and tasks',
            category: 'Work & chat',
            author: 'HubSpot',
            version: '1.0.0',
            docs: 'https://www.npmjs.com/package/@hubspot/mcp-server',
            keyUrl: 'https://app.hubspot.com/private-apps/',
            secrets: [{ name: 'HUBSPOT_PRIVATE_APP_TOKEN', label: 'HubSpot private app token' }],
            mcpServers: {
                hubspot: {
                    command: 'npx',
                    args: ['-y', '@hubspot/mcp-server'],
                    env: { PRIVATE_APP_ACCESS_TOKEN: '${HUBSPOT_PRIVATE_APP_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'metabase',
            title: 'Metabase',
            description: 'BI questions and dashboards',
            category: 'AI & data',
            author: 'Cognition (community, not Metabase)',
            version: '1.0.0',
            docs: 'https://www.npmjs.com/package/@cognitionai/metabase-mcp-server',
            keyUrl: 'https://www.metabase.com/docs/latest/people-and-groups/api-keys',
            secrets: [
                { name: 'METABASE_URL', label: 'Metabase instance URL', setting: true },
                { name: 'METABASE_API_KEY', label: 'Metabase API key' },
            ],
            mcpServers: {
                metabase: { command: 'npx', args: ['-y', '@cognitionai/metabase-mcp-server'] },
            },
        }),
        entry({
            name: 'parallel',
            title: 'Parallel',
            description: 'Web search and research',
            category: 'Search & docs',
            author: 'Parallel',
            version: '1.0.0',
            docs: 'https://docs.parallel.ai/integrations/mcp/search-mcp',
            keyUrl: 'https://platform.parallel.ai',
            secrets: [{ name: 'PARALLEL_API_KEY', label: 'Parallel API key' }],
            mcpServers: {
                parallel: {
                    url: 'https://search.parallel.ai/mcp',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${PARALLEL_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'ref',
            title: 'Ref',
            description: 'Docs search with less context',
            category: 'Search & docs',
            author: 'Ref',
            version: '1.0.0',
            docs: 'https://github.com/ref-tools/ref-tools-mcp',
            keyUrl: 'https://ref.tools',
            secrets: [{ name: 'REF_API_KEY', label: 'Ref API key' }],
            mcpServers: {
                ref: {
                    url: 'https://api.ref.tools/mcp',
                    transport: 'http',
                    headers: { 'x-ref-api-key': '${REF_API_KEY}' },
                },
            },
        }),
        entry({
            name: 'splunk',
            title: 'Splunk',
            description: 'SPL searches and indexes',
            category: 'Monitoring',
            author: 'Splunk (Cisco)',
            version: '1.0.0',
            docs: 'https://help.splunk.com/en/splunk-cloud-platform/mcp-server-for-splunk-platform/1.1/connecting-to-the-mcp-server-and-settings',
            secrets: [
                { name: 'SPLUNK_MCP_URL', label: 'MCP endpoint from Splunk app', setting: true },
                { name: 'SPLUNK_MCP_TOKEN', label: 'Splunk MCP encrypted token' },
            ],
            mcpServers: {
                splunk: {
                    url: '${SPLUNK_MCP_URL}',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${SPLUNK_MCP_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'square',
            title: 'Square',
            description: 'Payments, orders and inventory',
            category: 'Payments',
            author: 'Square (Block)',
            version: '1.0.0',
            docs: 'https://developer.squareup.com/docs/mcp',
            keyUrl: 'https://developer.squareup.com/apps',
            secrets: [
                { name: 'SQUARE_ACCESS_TOKEN', label: 'Square access token' },
                {
                    name: 'SQUARE_SANDBOX',
                    label: 'Set true for sandbox',
                    setting: true,
                    optional: true,
                },
            ],
            mcpServers: {
                square: {
                    command: 'npx',
                    args: ['-y', 'square-mcp-server', 'start'],
                    env: { ACCESS_TOKEN: '${SQUARE_ACCESS_TOKEN}', SANDBOX: '${SQUARE_SANDBOX}' },
                },
            },
        }),
        entry({
            name: 'zapier',
            title: 'Zapier',
            description: 'Actions across 8,000 apps',
            category: 'Work & chat',
            author: 'Zapier',
            version: '1.0.0',
            docs: 'https://docs.zapier.com/mcp/get-started/connect/other.md',
            keyUrl: 'https://mcp.zapier.com',
            secrets: [{ name: 'ZAPIER_MCP_TOKEN', label: 'Zapier MCP connection token' }],
            mcpServers: {
                zapier: {
                    url: 'https://mcp.zapier.com/api/v1/connect',
                    transport: 'http',
                    headers: { Authorization: 'Bearer ${ZAPIER_MCP_TOKEN}' },
                },
            },
        }),
        entry({
            name: 'aws-lambda',
            title: 'AWS Lambda',
            description: 'Run Lambda functions as tools',
            category: 'Cloud & deploys',
            author: 'AWS Labs',
            version: '1.0.0',
            docs: 'https://github.com/awslabs/mcp/tree/main/src/lambda-tool-mcp-server',
            keyUrl: 'https://console.aws.amazon.com/iam/home#/security_credentials',
            secrets: [
                { name: 'AWS_ACCESS_KEY_ID', label: 'AWS access key ID' },
                { name: 'AWS_SECRET_ACCESS_KEY', label: 'AWS secret access key' },
                { name: 'AWS_REGION', label: 'AWS region, e.g. us-east-1', setting: true },
                {
                    name: 'AWS_SESSION_TOKEN',
                    label: 'Session token for temporary credentials',
                    optional: true,
                },
            ],
            mcpServers: {
                'aws-lambda': { command: 'uvx', args: ['awslabs.lambda-tool-mcp-server@latest'] },
            },
        }),
        entry({
            name: 'aws-dynamodb',
            title: 'Amazon DynamoDB',
            description: 'DynamoDB data modelling',
            category: 'Databases',
            author: 'AWS Labs',
            version: '1.0.0',
            docs: 'https://github.com/awslabs/mcp/tree/main/src/dynamodb-mcp-server',
            keyUrl: 'https://console.aws.amazon.com/iam/home#/security_credentials',
            secrets: [
                { name: 'AWS_ACCESS_KEY_ID', label: 'AWS access key ID' },
                { name: 'AWS_SECRET_ACCESS_KEY', label: 'AWS secret access key' },
                { name: 'AWS_REGION', label: 'AWS region, e.g. us-east-1', setting: true },
                {
                    name: 'AWS_SESSION_TOKEN',
                    label: 'Session token for temporary credentials',
                    optional: true,
                },
            ],
            mcpServers: {
                'aws-dynamodb': { command: 'uvx', args: ['awslabs.dynamodb-mcp-server@latest'] },
            },
        }),
    ],
}
