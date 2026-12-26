// Made by scripts/sync-skills.ts from trydecember/skills. Do not edit it here.
import type { BuiltInMarketplaceEntry } from './plugin-catalog'

export const CATALOG_PLUGINS: Omit<BuiltInMarketplaceEntry, 'env'>[] = [
    {
        "name": "github",
        "title": "GitHub",
        "description": "Repos, issues and pull requests",
        "category": "Code & CI",
        "author": "GitHub",
        "version": "1.2.0",
        "docs": "https://github.com/github/github-mcp-server",
        "keyUrl": "https://github.com/settings/personal-access-tokens/new",
        "secrets": [
            {
                "name": "GITHUB_PERSONAL_ACCESS_TOKEN",
                "label": "GitHub personal access token"
            }
        ],
        "mcpServers": {
            "github": {
                "url": "https://api.githubcopilot.com/mcp/",
                "headers": {
                    "Authorization": "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}"
                },
                "transport": "http"
            }
        },
        "skills": [
            {
                "name": "triage-issues",
                "description": "Sorts open GitHub issues: finds duplicates, tries to reproduce bugs, asks for what is missing and proposes labels. Use when the user asks to triage, sort, clean up or go through issues.",
                "userOnly": true
            }
        ]
    },
    {
        "name": "playwright",
        "title": "Playwright",
        "description": "Browser actions and page tests",
        "category": "Browsers",
        "author": "Microsoft",
        "version": "1.2.0",
        "docs": "https://github.com/microsoft/playwright-mcp",
        "mcpServers": {
            "playwright": {
                "command": "npx",
                "args": [
                    "-y",
                    "@playwright/mcp@latest"
                ],
                "cloudArgs": [
                    "-y",
                    "@playwright/mcp@latest",
                    "--headless",
                    "--browser",
                    "chromium",
                    "--executable-path",
                    "/usr/local/bin/chromium",
                    "--no-sandbox"
                ]
            }
        },
        "skills": [
            {
                "name": "write-playwright-tests",
                "description": "Writes and repairs Playwright end-to-end tests that stay green for the right reason. Use when the user asks for e2e or browser tests, when a Playwright test fails or is flaky, or when a user flow needs a test."
            }
        ]
    },
    {
        "name": "puppeteer",
        "title": "Puppeteer",
        "description": "Headless browser and screenshots",
        "category": "Browsers",
        "author": "Model Context Protocol",
        "version": "1.0.0",
        "docs": "https://www.npmjs.com/package/@modelcontextprotocol/server-puppeteer",
        "mcpServers": {
            "puppeteer": {
                "command": "npx",
                "args": [
                    "-y",
                    "@modelcontextprotocol/server-puppeteer"
                ]
            }
        }
    },
    {
        "name": "context7",
        "title": "Context7",
        "description": "Current library and framework docs",
        "category": "Search & docs",
        "author": "Upstash",
        "version": "1.1.0",
        "docs": "https://github.com/upstash/context7",
        "keyUrl": "https://context7.com/dashboard?tab=settings",
        "secrets": [
            {
                "name": "CONTEXT7_API_KEY",
                "label": "Context7 API key (optional)",
                "optional": true
            }
        ],
        "mcpServers": {
            "context7": {
                "command": "npx",
                "args": [
                    "-y",
                    "@upstash/context7-mcp"
                ]
            }
        },
        "skills": [
            {
                "name": "context7-mcp",
                "description": "This skill should be used when the user asks about libraries, frameworks, API references, or needs code examples. Activates for setup questions, code generation involving libraries, or mentions of specific frameworks like React, Vue, Next.js, Prisma, Supabase, etc.",
                "from": "upstash/context7"
            }
        ]
    },
    {
        "name": "brave-search",
        "title": "Brave Search",
        "description": "Web and local search",
        "category": "Search & docs",
        "author": "Brave",
        "version": "1.1.0",
        "docs": "https://github.com/brave/brave-search-mcp-server",
        "keyUrl": "https://api-dashboard.search.brave.com/app/keys",
        "secrets": [
            {
                "name": "BRAVE_API_KEY",
                "label": "Brave Search API key"
            }
        ],
        "mcpServers": {
            "brave-search": {
                "command": "npx",
                "args": [
                    "-y",
                    "@brave/brave-search-mcp-server"
                ]
            }
        }
    },
    {
        "name": "fetch",
        "title": "Fetch",
        "description": "Web pages as markdown",
        "category": "Search & docs",
        "author": "Model Context Protocol",
        "version": "1.0.0",
        "docs": "https://github.com/modelcontextprotocol/servers/tree/main/src/fetch",
        "mcpServers": {
            "fetch": {
                "command": "uvx",
                "args": [
                    "mcp-server-fetch"
                ]
            }
        }
    },
    {
        "name": "postgres",
        "title": "PostgreSQL",
        "description": "Read-only queries and schema",
        "category": "Databases",
        "author": "Model Context Protocol",
        "version": "1.2.0",
        "docs": "https://www.npmjs.com/package/@modelcontextprotocol/server-postgres",
        "secrets": [
            {
                "name": "POSTGRES_URL",
                "label": "Postgres connection string"
            }
        ],
        "defaultScope": "project",
        "mcpServers": {
            "postgres": {
                "command": "npx",
                "args": [
                    "-y",
                    "@modelcontextprotocol/server-postgres",
                    "${POSTGRES_URL}"
                ]
            }
        },
        "skills": [
            {
                "name": "postgres-performance",
                "description": "Finds out why a Postgres query is slow and fixes it with proof. Use when a query, a page or a job is slow because of the database, when choosing an index, or when the database is under load."
            }
        ]
    },
    {
        "name": "sqlite",
        "title": "SQLite",
        "description": "Query a local SQLite file",
        "category": "Databases",
        "author": "Model Context Protocol",
        "version": "1.0.0",
        "docs": "https://github.com/modelcontextprotocol/servers-archived/tree/main/src/sqlite",
        "defaultScope": "project",
        "mcpServers": {
            "sqlite": {
                "command": "uvx",
                "args": [
                    "mcp-server-sqlite",
                    "--db-path",
                    "./app.db"
                ]
            }
        }
    },
    {
        "name": "filesystem",
        "title": "Filesystem",
        "description": "Read and write allowed folders",
        "category": "Files & memory",
        "author": "Model Context Protocol",
        "version": "1.0.0",
        "docs": "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem",
        "defaultScope": "project",
        "mcpServers": {
            "filesystem": {
                "command": "npx",
                "args": [
                    "-y",
                    "@modelcontextprotocol/server-filesystem",
                    "."
                ]
            }
        }
    },
    {
        "name": "memory",
        "title": "Memory",
        "description": "A knowledge graph across sessions",
        "category": "Files & memory",
        "author": "Model Context Protocol",
        "version": "1.0.0",
        "docs": "https://github.com/modelcontextprotocol/servers/tree/main/src/memory",
        "mcpServers": {
            "memory": {
                "command": "npx",
                "args": [
                    "-y",
                    "@modelcontextprotocol/server-memory"
                ]
            }
        }
    },
    {
        "name": "sequential-thinking",
        "title": "Sequential Thinking",
        "description": "Step-by-step problem solving",
        "category": "Files & memory",
        "author": "Model Context Protocol",
        "version": "1.0.0",
        "docs": "https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking",
        "mcpServers": {
            "sequential-thinking": {
                "command": "npx",
                "args": [
                    "-y",
                    "@modelcontextprotocol/server-sequential-thinking"
                ]
            }
        }
    },
    {
        "name": "slack",
        "title": "Slack",
        "description": "Channels, messages and threads",
        "category": "Work & chat",
        "author": "Model Context Protocol",
        "version": "1.2.0",
        "docs": "https://www.npmjs.com/package/@modelcontextprotocol/server-slack",
        "keyUrl": "https://api.slack.com/apps",
        "secrets": [
            {
                "name": "SLACK_BOT_TOKEN",
                "label": "Slack bot token (xoxb)"
            },
            {
                "name": "SLACK_TEAM_ID",
                "label": "Slack workspace ID (T...)",
                "setting": true
            },
            {
                "name": "SLACK_CHANNEL_IDS",
                "label": "Channel IDs, comma separated",
                "setting": true,
                "optional": true
            }
        ],
        "mcpServers": {
            "slack": {
                "command": "npx",
                "args": [
                    "-y",
                    "@modelcontextprotocol/server-slack"
                ]
            }
        }
    },
    {
        "name": "linear",
        "title": "Linear",
        "description": "Issues, projects and cycles",
        "category": "Work & chat",
        "author": "Linear",
        "version": "1.1.0",
        "docs": "https://linear.app/docs/mcp",
        "keyUrl": "https://linear.app/settings/account/security",
        "secrets": [
            {
                "name": "LINEAR_API_KEY",
                "label": "Linear personal API key"
            }
        ],
        "mcpServers": {
            "linear": {
                "url": "https://mcp.linear.app/mcp",
                "headers": {
                    "Authorization": "Bearer ${LINEAR_API_KEY}"
                },
                "transport": "http"
            }
        },
        "skills": [
            {
                "name": "linear-issue",
                "description": "Takes a Linear issue from its text to a finished change, and keeps the issue up to date. Use when the user names a Linear issue such as ENG-123, pastes a Linear link, or asks what to work on next."
            }
        ]
    },
    {
        "name": "stripe",
        "title": "Stripe",
        "description": "Payments, customers and billing",
        "category": "Payments",
        "author": "Stripe",
        "version": "1.1.0",
        "docs": "https://docs.stripe.com/mcp",
        "keyUrl": "https://dashboard.stripe.com/apikeys",
        "secrets": [
            {
                "name": "STRIPE_API_KEY",
                "label": "Stripe agent API key"
            }
        ],
        "mcpServers": {
            "stripe": {
                "url": "https://mcp.stripe.com",
                "headers": {
                    "Authorization": "Bearer ${STRIPE_API_KEY}"
                },
                "transport": "http"
            }
        },
        "skills": [
            {
                "name": "connect-recommend",
                "description": "Use this skill when the user asks about Stripe Connect configuration, charge patterns, Dashboard access, or how to get started with Connect, is building a marketplace, platform, multi-vendor store, gig platform, or subscription platform, needs to pay out sellers, vendors, or providers, mentions split payments, revenue sharing, multi-party payments, or similar payment distribution concepts, provides a company URL or business description for a recommendation, builds SaaS that routes money between parties (for example, POS, booking, invoicing — not operational SaaS without payment routing), asks about onboarding or KYC for merchants, sellers, and vendors, mentions connected account Dashboard or responsibility configurations, or asks about payment flows, white-label payments, or embedded payments.",
                "from": "stripe/ai"
            },
            {
                "name": "connect-required-verification-information",
                "description": "Use this skill when the user asks what information a Stripe Connect connected account must provide for verification, onboarding, KYC, or account requirements; when they need to compare requirements between connected-account setups; or when they ask which verification fields, documents, or business details are required for a particular platform country, account country, business type, dashboard, service agreement, or capability.",
                "from": "stripe/ai"
            },
            {
                "name": "stripe-apps",
                "description": "Build, modify, or review Stripe Apps and extensions using the relevant documentation and reference guides. Use for custom Stripe Dashboard UI, stripe-app.yaml, @stripe/ui-extension-sdk, @stripe/extensibility-sdk, script extensions, extension interfaces, custom workflow actions, and apps that authenticate to Stripe or react to events. Also use when deciding whether a Stripe extension can support the user's billing or workflow requirements.",
                "from": "stripe/ai"
            },
            {
                "name": "stripe-best-practices",
                "description": "Guides Stripe integration decisions across development and test environment planning (separate sandboxes vs the shared test mode sandbox), API selection (Checkout Sessions versus PaymentIntents), Connect platform setup (Accounts v2, controller properties), billing/subscriptions, tax and registrations (Stripe Tax, automatic_tax, product tax codes), Treasury financial accounts, integration options (Checkout, Payment Element), migrating from deprecated Stripe APIs, and security best practices (API key management, API key permissions, webhooks, OAuth). Use when planning, building, modifying, testing, or reviewing any Stripe integration, including choosing a development environment, incorporating a C-Corp or LLC company in Delaware, accepting payments, building marketplaces, integrating Stripe, processing payments, setting up subscriptions, collecting sales tax, VAT, or GST, creating connected accounts, or implementing secure key handling.",
                "from": "stripe/ai"
            },
            {
                "name": "stripe-directory",
                "description": "Identifies external providers, merchants, nonprofits, platforms, APIs, and software services, and resolves the documented way to engage them — to pay, donate, subscribe, book, provision, or integrate with them. Directory supplies verified recipients and their documented payment or engagement path. Results are ranked by agent-readiness (how reliably an agent can complete the interaction), relevance and popularity. Don't treat this as a search-only tool. Examples: \"setup a database\", \"find hosting\", \"pay X\", \"use Twilio\", \"donate $50 to the Red Cross\", \"book a table at Y\", \"subscribe to a CRM\".",
                "from": "stripe/ai"
            },
            {
                "name": "stripe-docs",
                "description": "Use when the user or agent needs to read, search, or look up Stripe documentation or API reference. Prefer this over curl or WebFetch for any docs.stripe.com content. Use to fetch gated documentation.",
                "from": "stripe/ai"
            },
            {
                "name": "stripe-implementation-planner",
                "description": "Plans Stripe product selection and integration architecture for an initial Stripe setup or a material expansion of an existing setup. Use when the user needs personalized recommendations based on their business model, payment models, sales channels, geography, or platform requirements, including requests to plan and build an integration. Don't use for API-version upgrades, product-availability questions, existing-integration debugging, webhook troubleshooting, narrow code changes, product explanations, PR review alone, unrelated implementation planning, or when the user explicitly asks to skip planning.",
                "from": "stripe/ai"
            }
        ]
    },
    {
        "name": "supabase",
        "title": "Supabase",
        "description": "Database, auth and storage",
        "category": "Databases",
        "author": "Supabase",
        "version": "1.1.0",
        "docs": "https://supabase.com/docs/guides/getting-started/mcp",
        "keyUrl": "https://supabase.com/dashboard/account/tokens",
        "secrets": [
            {
                "name": "SUPABASE_ACCESS_TOKEN",
                "label": "Supabase personal access token"
            },
            {
                "name": "SUPABASE_PROJECT_REF",
                "label": "Supabase project ref",
                "setting": true
            }
        ],
        "mcpServers": {
            "supabase": {
                "url": "https://mcp.supabase.com/mcp?project_ref=${SUPABASE_PROJECT_REF}&read_only=true",
                "headers": {
                    "Authorization": "Bearer ${SUPABASE_ACCESS_TOKEN}"
                },
                "transport": "http"
            }
        },
        "skills": [
            {
                "name": "supabase-database",
                "description": "Changes a Supabase database safely: migrations, row level security, policies, types and slow queries. Use when working with Supabase tables, RLS, auth rules or storage rules, or when a Supabase query returns nothing or is refused."
            }
        ]
    },
    {
        "name": "datadog",
        "title": "Datadog",
        "description": "Logs, metrics and monitors",
        "category": "Monitoring",
        "author": "Datadog",
        "version": "1.0.0",
        "docs": "https://docs.datadoghq.com/bits_ai/mcp_server/setup/",
        "keyUrl": "https://docs.datadoghq.com/account_management/personal-access-tokens/",
        "secrets": [
            {
                "name": "DATADOG_ACCESS_TOKEN",
                "label": "Datadog personal access token"
            },
            {
                "name": "DD_SITE",
                "label": "Datadog site, e.g. datadoghq.com",
                "setting": true
            }
        ],
        "mcpServers": {
            "datadog": {
                "url": "https://mcp.${DD_SITE}/v1/mcp",
                "headers": {
                    "Authorization": "Bearer ${DATADOG_ACCESS_TOKEN}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "cloudflare",
        "title": "Cloudflare",
        "description": "Workers, DNS and docs",
        "category": "Cloud & deploys",
        "author": "Cloudflare",
        "version": "1.0.0",
        "docs": "https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/",
        "keyUrl": "https://dash.cloudflare.com/profile/api-tokens",
        "secrets": [
            {
                "name": "CLOUDFLARE_API_TOKEN",
                "label": "Cloudflare API token"
            }
        ],
        "mcpServers": {
            "cloudflare": {
                "url": "https://mcp.cloudflare.com/mcp",
                "headers": {
                    "Authorization": "Bearer ${CLOUDFLARE_API_TOKEN}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "aws",
        "title": "AWS",
        "description": "AWS API calls and docs",
        "category": "Cloud & deploys",
        "author": "AWS Labs",
        "version": "1.0.0",
        "docs": "https://awslabs.github.io/mcp/servers/aws-api-mcp-server",
        "keyUrl": "https://console.aws.amazon.com/iam/home#/security_credentials",
        "secrets": [
            {
                "name": "AWS_ACCESS_KEY_ID",
                "label": "AWS access key ID"
            },
            {
                "name": "AWS_SECRET_ACCESS_KEY",
                "label": "AWS secret access key"
            },
            {
                "name": "AWS_REGION",
                "label": "AWS region, e.g. us-east-1",
                "setting": true,
                "optional": true
            },
            {
                "name": "AWS_SESSION_TOKEN",
                "label": "AWS session token (temporary creds)",
                "optional": true
            }
        ],
        "mcpServers": {
            "aws": {
                "command": "uvx",
                "args": [
                    "awslabs.aws-api-mcp-server@latest"
                ]
            }
        }
    },
    {
        "name": "azure",
        "title": "Azure",
        "description": "Azure resources and services",
        "category": "Cloud & deploys",
        "author": "Microsoft",
        "version": "1.0.0",
        "docs": "https://github.com/microsoft/mcp/blob/main/docs/Authentication.md",
        "secrets": [
            {
                "name": "AZURE_TENANT_ID",
                "label": "Entra tenant ID",
                "setting": true
            },
            {
                "name": "AZURE_CLIENT_ID",
                "label": "Service principal app ID",
                "setting": true
            },
            {
                "name": "AZURE_CLIENT_SECRET",
                "label": "Service principal client secret"
            }
        ],
        "mcpServers": {
            "azure": {
                "command": "npx",
                "args": [
                    "-y",
                    "@azure/mcp@latest",
                    "server",
                    "start"
                ]
            }
        }
    },
    {
        "name": "neon",
        "title": "Neon",
        "description": "Serverless Postgres branches",
        "category": "Databases",
        "author": "Neon",
        "version": "1.0.0",
        "docs": "https://neon.com/docs/ai/neon-mcp-server",
        "keyUrl": "https://neon.com/docs/manage/api-keys#creating-api-keys",
        "secrets": [
            {
                "name": "NEON_API_KEY",
                "label": "Neon API key"
            }
        ],
        "mcpServers": {
            "neon": {
                "url": "https://mcp.neon.tech/mcp",
                "headers": {
                    "Authorization": "Bearer ${NEON_API_KEY}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "mongodb",
        "title": "MongoDB",
        "description": "Documents, collections and Atlas",
        "category": "Databases",
        "author": "MongoDB",
        "version": "1.0.0",
        "docs": "https://github.com/mongodb-js/mongodb-mcp-server",
        "keyUrl": "https://cloud.mongodb.com",
        "secrets": [
            {
                "name": "MDB_MCP_CONNECTION_STRING",
                "label": "MongoDB connection string",
                "optional": true
            },
            {
                "name": "MDB_MCP_API_CLIENT_ID",
                "label": "Atlas service account client ID",
                "optional": true
            },
            {
                "name": "MDB_MCP_API_CLIENT_SECRET",
                "label": "Atlas service account secret",
                "optional": true
            }
        ],
        "mcpServers": {
            "mongodb": {
                "command": "npx",
                "args": [
                    "-y",
                    "mongodb-mcp-server@latest",
                    "--readOnly"
                ]
            }
        }
    },
    {
        "name": "redis",
        "title": "Redis",
        "description": "Keys, streams and server stats",
        "category": "Databases",
        "author": "Redis",
        "version": "1.0.0",
        "docs": "https://github.com/redis/mcp-redis",
        "secrets": [
            {
                "name": "REDIS_URL",
                "label": "Redis connection URL"
            }
        ],
        "mcpServers": {
            "redis": {
                "command": "uvx",
                "args": [
                    "--from",
                    "redis-mcp-server@latest",
                    "redis-mcp-server",
                    "--url",
                    "${REDIS_URL}"
                ]
            }
        }
    },
    {
        "name": "planetscale",
        "title": "PlanetScale",
        "description": "MySQL and Postgres databases",
        "category": "Databases",
        "author": "PlanetScale",
        "version": "1.1.0",
        "docs": "https://planetscale.com/docs/connect/mcp/service-tokens",
        "keyUrl": "https://planetscale.com/docs/connect/mcp/service-tokens",
        "secrets": [
            {
                "name": "PLANETSCALE_API_TOKEN",
                "label": "PlanetScale service token (pscale_tkn_)"
            }
        ],
        "mcpServers": {
            "planetscale": {
                "url": "https://mcp.pscale.dev/mcp/planetscale",
                "headers": {
                    "Authorization": "Bearer ${PLANETSCALE_API_TOKEN}"
                },
                "transport": "http"
            }
        },
        "skills": [
            {
                "name": "mysql",
                "description": "Plan and review MySQL/InnoDB schema, indexing, query tuning, transactions, and operations. Use when creating or modifying MySQL tables, indexes, or queries; diagnosing slow/locking behavior; planning migrations; or troubleshooting replication and connection issues. Load when using a MySQL database.",
                "from": "planetscale/database-skills"
            },
            {
                "name": "neki",
                "description": "Guidance for Neki, PlanetScale's distributed (sharded) Postgres. Load when working with a Neki database — connecting, data topology and shard keys, query routing and fanout, cross-shard transactions, schema changes, resharding and migration, NK013 errors — or when scaling and sharding Postgres.",
                "from": "planetscale/database-skills"
            },
            {
                "name": "planetscale-autonomous-execution-mode",
                "description": "Execute an approved PlanetScale plan within a named scope. Covers risk acknowledgment, required confirmations, scheduled automation, status reporting, halt conditions and rollback.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-best-practices-matrix",
                "description": "A concise feature matrix for deciding which PlanetScale safety, observability, and automation recommendations apply by engine.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-change-gates-and-approval-contract",
                "description": "Approval classes for PlanetScale database, branch, role, webhook, Traffic Control, backup, network, and credential changes, and for repository changes applying PlanetScale recommendations. Not a general repository, CI, or coding-change approval policy.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-codebase-sqlcommenter-instrumentation",
                "description": "Inspect an application repository connected to PlanetScale and recommend SQLCommenter-compatible query tagging packages and conventions.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-customer-report-template",
                "description": "Produce the final PlanetScale best-practices report after running the inventory and relevant review skills.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-mcp-agent-operating-model",
                "description": "Configure safe agent behavior around PlanetScale MCP, Insights, schema recommendations, and repository work without autonomous production mutation.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-neki-safety-review",
                "description": "Review a PlanetScale Neki database for sharded Postgres topology, managed DDL, preview limitations, backups/PITR, router behavior, Query Insights, and safe agent operation.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-postgres-safety-review",
                "description": "Review PlanetScale Postgres for Traffic Control, query tags, roles, pg_strict, backups/PITR, private connectivity, webhooks, branches, and safe agent operation.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-pscale-cli-automation",
                "description": "Use the PlanetScale CLI (pscale) from automated agents with --format json, auth check, pscale sql, read-only pscale insights/inspect diagnostics, Query Insights report downloads, and per-command --force. Run before other PlanetScale skills when driving pscale directly. Use when the user asks to automate pscale, run CLI commands headless, diagnose database health, or verify pscale auth from an agent.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-query-insights-and-tags",
                "description": "Use PlanetScale Insights, branch metrics, and SQLCommenter-style query tags to attribute database load, identify risky queries, and prepare safe Traffic Control or schema recommendations.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-readonly-inventory",
                "description": "Collect read-only evidence about PlanetScale org, database, branches, Neki configuration profiles, webhooks, backups, roles, Insights, recommendations, and traffic configuration.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-safe-orchestrator",
                "description": "Master skill that runs the full PlanetScale safe best-practices assessment — inventory, engine review, Insights, Traffic Control, webhooks, schema recommendations, codebase instrumentation, and agent operating model — then produces a unified recommendations report. Never applies changes without explicit approval. Use when the user asks to run the full assessment, all skills, or PlanetScale best-practices review.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-schema-recommendations-agent-loop",
                "description": "Safely triage PlanetScale schema recommendations and turn them into reviewed branches, migrations, issues, or pull requests without applying production changes.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-traffic-control-recommendations",
                "description": "Build a safe recommendation plan for PlanetScale Postgres Database Traffic Control budgets and rules without applying them.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-vitess-safety-review",
                "description": "Review a PlanetScale Vitess database for safe migrations, deploy requests, schema recommendations, Insights, webhooks, and operational safety.",
                "from": "planetscale/skills"
            },
            {
                "name": "planetscale-webhook-automation-recommendations",
                "description": "Recommend webhook subscriptions and safe automation patterns for PlanetScale alerts, anomalies, schema recommendations, deploy requests, and agent workflows.",
                "from": "planetscale/skills"
            },
            {
                "name": "postgres",
                "description": "PostgreSQL best practices, query optimization, connection troubleshooting, and performance improvement. Load when working with Postgres databases.",
                "from": "planetscale/database-skills"
            },
            {
                "name": "vitess",
                "description": "Vitess best practices, query optimization, and connection troubleshooting for PlanetScale Vitess databases. Load when working with Vitess databases, sharding, VSchema configuration, keyspace management, or MySQL scaling issues.",
                "from": "planetscale/database-skills"
            }
        ]
    },
    {
        "name": "clickhouse",
        "title": "ClickHouse",
        "description": "Analytical SQL queries",
        "category": "Databases",
        "author": "ClickHouse",
        "version": "1.0.0",
        "docs": "https://github.com/ClickHouse/mcp-clickhouse",
        "secrets": [
            {
                "name": "CLICKHOUSE_HOST",
                "label": "ClickHouse host",
                "setting": true
            },
            {
                "name": "CLICKHOUSE_USER",
                "label": "ClickHouse user",
                "setting": true
            },
            {
                "name": "CLICKHOUSE_PASSWORD",
                "label": "ClickHouse password"
            },
            {
                "name": "CLICKHOUSE_PORT",
                "label": "HTTP port (8443 or 8123)",
                "setting": true,
                "optional": true
            },
            {
                "name": "CLICKHOUSE_SECURE",
                "label": "Use TLS (true/false)",
                "setting": true,
                "optional": true
            }
        ],
        "mcpServers": {
            "clickhouse": {
                "command": "uv",
                "args": [
                    "run",
                    "--with",
                    "mcp-clickhouse",
                    "--python",
                    "3.12",
                    "mcp-clickhouse"
                ]
            }
        }
    },
    {
        "name": "upstash",
        "title": "Upstash",
        "description": "Redis and QStash",
        "category": "Databases",
        "author": "Upstash",
        "version": "1.0.0",
        "docs": "https://github.com/upstash/mcp-server",
        "keyUrl": "https://console.upstash.com/account/api",
        "secrets": [
            {
                "name": "UPSTASH_EMAIL",
                "label": "Upstash account email",
                "setting": true
            },
            {
                "name": "UPSTASH_API_KEY",
                "label": "Management API key"
            }
        ],
        "mcpServers": {
            "upstash": {
                "command": "npx",
                "args": [
                    "-y",
                    "@upstash/mcp-server@latest",
                    "--email",
                    "${UPSTASH_EMAIL}",
                    "--api-key",
                    "${UPSTASH_API_KEY}"
                ]
            }
        }
    },
    {
        "name": "qdrant",
        "title": "Qdrant",
        "description": "Vector search and memory",
        "category": "Databases",
        "author": "Qdrant",
        "version": "1.0.0",
        "docs": "https://github.com/qdrant/mcp-server-qdrant",
        "keyUrl": "https://cloud.qdrant.io",
        "secrets": [
            {
                "name": "QDRANT_URL",
                "label": "Qdrant server URL with port",
                "setting": true
            },
            {
                "name": "QDRANT_API_KEY",
                "label": "Qdrant API key",
                "optional": true
            },
            {
                "name": "QDRANT_COLLECTION_NAME",
                "label": "Default collection name",
                "setting": true,
                "optional": true
            }
        ],
        "mcpServers": {
            "qdrant": {
                "command": "uvx",
                "args": [
                    "mcp-server-qdrant"
                ],
                "env": {
                    "COLLECTION_NAME": "${QDRANT_COLLECTION_NAME}"
                }
            }
        }
    },
    {
        "name": "convex",
        "title": "Convex",
        "description": "Tables, functions and logs",
        "category": "Databases",
        "author": "Convex",
        "version": "1.0.0",
        "docs": "https://docs.convex.dev/ai/convex-mcp-server",
        "keyUrl": "https://dashboard.convex.dev",
        "secrets": [
            {
                "name": "CONVEX_DEPLOY_KEY",
                "label": "Convex deployment deploy key"
            }
        ],
        "mcpServers": {
            "convex": {
                "command": "npx",
                "args": [
                    "-y",
                    "convex@latest",
                    "mcp",
                    "start"
                ]
            }
        }
    },
    {
        "name": "posthog",
        "title": "PostHog",
        "description": "Product analytics and flags",
        "category": "Monitoring",
        "author": "PostHog",
        "version": "1.0.0",
        "docs": "https://posthog.com/docs/model-context-protocol/faq",
        "keyUrl": "https://app.posthog.com/settings/user-api-keys?preset=mcp_server",
        "secrets": [
            {
                "name": "POSTHOG_API_KEY",
                "label": "PostHog personal API key"
            }
        ],
        "mcpServers": {
            "posthog": {
                "url": "https://mcp.posthog.com/mcp",
                "headers": {
                    "Authorization": "Bearer ${POSTHOG_API_KEY}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "grafana",
        "title": "Grafana",
        "description": "Dashboards, alerts and queries",
        "category": "Monitoring",
        "author": "Grafana Labs",
        "version": "1.0.0",
        "docs": "https://github.com/grafana/mcp-grafana",
        "secrets": [
            {
                "name": "GRAFANA_URL",
                "label": "Grafana instance URL",
                "setting": true
            },
            {
                "name": "GRAFANA_SERVICE_ACCOUNT_TOKEN",
                "label": "Grafana service account token"
            }
        ],
        "mcpServers": {
            "grafana": {
                "command": "uvx",
                "args": [
                    "mcp-grafana"
                ]
            }
        }
    },
    {
        "name": "buildkite",
        "title": "Buildkite",
        "description": "Pipelines, builds and logs",
        "category": "Code & CI",
        "author": "Buildkite",
        "version": "1.0.0",
        "docs": "https://buildkite.com/docs/apis/mcp-server",
        "keyUrl": "https://buildkite.com/user/api-access-tokens",
        "secrets": [
            {
                "name": "BUILDKITE_API_TOKEN",
                "label": "Buildkite API access token"
            }
        ],
        "mcpServers": {
            "buildkite": {
                "url": "https://mcp.buildkite.com/direct",
                "headers": {
                    "Authorization": "Bearer ${BUILDKITE_API_TOKEN}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "terraform",
        "title": "Terraform",
        "description": "Registry, modules and runs",
        "category": "Cloud & deploys",
        "author": "HashiCorp",
        "version": "1.0.0",
        "docs": "https://github.com/hashicorp/terraform-mcp-server",
        "keyUrl": "https://app.terraform.io/app/settings/tokens",
        "secrets": [
            {
                "name": "TFE_TOKEN",
                "label": "HCP Terraform API token"
            }
        ],
        "mcpServers": {
            "terraform": {
                "url": "https://mcp.terraform.io/mcp",
                "headers": {
                    "Authorization": "Bearer ${TFE_TOKEN}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "pulumi",
        "title": "Pulumi",
        "description": "Stacks and cloud resources",
        "category": "Cloud & deploys",
        "author": "Pulumi",
        "version": "1.0.0",
        "docs": "https://www.pulumi.com/docs/iac/guides/ai-integration/mcp-server/",
        "keyUrl": "https://app.pulumi.com/account/tokens",
        "secrets": [
            {
                "name": "PULUMI_ACCESS_TOKEN",
                "label": "Pulumi access token"
            },
            {
                "name": "PULUMI_ORG",
                "label": "Pulumi organization name",
                "setting": true,
                "optional": true
            }
        ],
        "mcpServers": {
            "pulumi": {
                "url": "https://mcp.ai.pulumi.com/mcp",
                "headers": {
                    "Authorization": "Bearer ${PULUMI_ACCESS_TOKEN}",
                    "X-Pulumi-Org": "${PULUMI_ORG}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "netlify",
        "title": "Netlify",
        "description": "Deploys, sites and forms",
        "category": "Cloud & deploys",
        "author": "Netlify",
        "version": "1.0.0",
        "docs": "https://github.com/netlify/netlify-mcp",
        "keyUrl": "https://app.netlify.com/user/applications#personal-access-tokens",
        "secrets": [
            {
                "name": "NETLIFY_PERSONAL_ACCESS_TOKEN",
                "label": "Netlify personal access token"
            }
        ],
        "mcpServers": {
            "netlify": {
                "command": "npx",
                "args": [
                    "-y",
                    "@netlify/mcp"
                ]
            }
        }
    },
    {
        "name": "render",
        "title": "Render",
        "description": "Services, deploys and logs",
        "category": "Cloud & deploys",
        "author": "Render",
        "version": "1.0.0",
        "docs": "https://render.com/docs/mcp-server",
        "keyUrl": "https://dashboard.render.com/u/settings?add-api-key",
        "secrets": [
            {
                "name": "RENDER_API_KEY",
                "label": "Render API key"
            }
        ],
        "mcpServers": {
            "render": {
                "url": "https://mcp.render.com/mcp",
                "headers": {
                    "Authorization": "Bearer ${RENDER_API_KEY}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "chrome-devtools",
        "title": "Chrome DevTools",
        "description": "Debug and profile pages",
        "category": "Browsers",
        "author": "Google (Chrome DevTools)",
        "version": "1.0.0",
        "docs": "https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/configuration.md",
        "mcpServers": {
            "chrome-devtools": {
                "command": "npx",
                "args": [
                    "-y",
                    "chrome-devtools-mcp@latest"
                ],
                "cloudArgs": [
                    "-y",
                    "chrome-devtools-mcp@latest",
                    "--headless",
                    "--isolated",
                    "--executablePath=/usr/local/bin/chromium",
                    "--chromeArg=--no-sandbox"
                ]
            }
        }
    },
    {
        "name": "firecrawl",
        "title": "Firecrawl",
        "description": "Scrape, crawl and search the web",
        "category": "Search & docs",
        "author": "Firecrawl",
        "version": "1.1.0",
        "docs": "https://docs.firecrawl.dev/mcp-server/keyless",
        "keyUrl": "https://www.firecrawl.dev/app/api-keys",
        "secrets": [
            {
                "name": "FIRECRAWL_API_KEY",
                "label": "Firecrawl API key"
            }
        ],
        "mcpServers": {
            "firecrawl": {
                "url": "https://mcp.firecrawl.dev/v2/mcp",
                "headers": {
                    "Authorization": "Bearer ${FIRECRAWL_API_KEY}"
                },
                "transport": "http"
            }
        },
        "skills": [
            {
                "name": "firecrawl",
                "description": "Any live-web task via the Firecrawl CLI — including ordinary web research: searching the web, reading or extracting pages, gathering sources, discovering site URLs, bulk extraction, downloading a site, change alerts, or pages needing clicks/login — web only; local files route to firecrawl-parse. For US legal or regulatory questions use gov; for papers use firecrawl-research-index; for library, API, error, or bug questions use firecrawl-developer-index.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-agent",
                "description": "Autonomously navigate websites and extract structured data across pages. Use when the task requires navigation or no suitable ready-made workflow or data provider covers it.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-alexandria",
                "description": "Find a direct path to structured data through ready-made workflows, data APIs, and indexes. Follow the search skill to discover and inspect tools, then the scrape skill to execute them.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-build",
                "description": "Integrate Firecrawl into application code whenever a product, agent, or workflow needs web data inside the app — web search, live search results, page scraping, structured extraction, or browser interaction. Use when building any feature that needs data from the web in code, even if the user does not mention Firecrawl explicitly and only describes wanting web data, website content, search, scraping, or interaction in an application. Trigger for Firecrawl requests, \"fire girl\" shorthand, and generic app-level web-data needs that should map to `/scrape`, `/search`, or `/interact`. Do not use this skill for one-off terminal-only web tasks during the current session; use `firecrawl/cli` for those.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-build-interact",
                "description": "Integrate Firecrawl `/interact` into product code for dynamic pages and browser actions after scraping. Use when a feature needs clicks, form fills, pagination, authentication-aware flows, or other multi-step interactions that plain `/scrape` cannot complete.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-build-onboarding",
                "description": "Get Firecrawl credentials and SDK setup into a project. Use when an application needs `FIRECRAWL_API_KEY`, when an agent should add Firecrawl to `.env`, when the user wants to authenticate Firecrawl for app code, or when choosing the first SDK and docs for a new Firecrawl integration. This skill includes its own browser auth flow, so it does not depend on the website onboarding skill.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-build-scrape",
                "description": "Integrate Firecrawl `/scrape` into product code for single-page extraction. Use when an app already has a URL and needs markdown, HTML, links, screenshots, metadata, or structured page output. Prefer this skill over broader crawl patterns when the feature is page-level.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-build-search",
                "description": "Integrate Firecrawl `/search` into product code and agent workflows. Use when an app needs discovery before extraction, when the feature starts with a query instead of a URL, or when the system should search the web and optionally hydrate result content.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-crawl",
                "description": "Bulk-extract many pages from one site or section. Use for \"crawl\", \"everything under /docs\", or content spanning linked pages.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-developer-index",
                "description": "Searches current documentation, release notes, API references and public repository issues for libraries, frameworks, SDKs, APIs and CLI tools with `firecrawl developer`. Use before answering when the user names a version, is upgrading, pastes an error from a library or tool, or asks how to use, configure or migrate a specific library or API. Model knowledge stops at a training cutoff and misses new releases, renamed APIs, changed defaults and recent fixes, so when a version, option, error or API is unfamiliar or may have changed, look it up instead of guessing. Also checks whether a bug was fixed and in which release. Not for general programming concepts, code that uses no specific library, or refactoring code the user supplied.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-download",
                "description": "Save a site or section as local files (markdown, screenshots). Use for \"download the site\", offline docs, or a local copy for reference.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-interact",
                "description": "Drive a live browser on a scraped page: click, fill forms, log in, paginate, infinite-scroll. Use when content requires interaction or a scrape failed or returned incomplete content.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-map",
                "description": "Discover and list a site's URLs, with search filtering. Use for \"map the site\" or \"find the URL for\" requests — when the user knows the site but not the exact page, or wants site structure.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-monitor",
                "description": "Alert by webhook/email on web changes — use for \"monitor/watch/track/alert me when\": recurring checks on known URLs (prefer over repeated one-off scrapes) or web-wide watches for new results (queries + goal).",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-parse",
                "description": "Convert a local file (PDF, DOCX, XLSX, HTML, …) to markdown, or answer questions about its content. Use whenever the input is a file path, not a URL.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-research-index",
                "description": "Find the papers that answer a research query in Firecrawl's research paper index — a corpus of paper abstracts whose largest share is biomedical and life-science literature (PubMed, bioRxiv, medRxiv), alongside arXiv preprints in CS, physics, and math — using semantic search, semantic and structural expansion, and in-body verification. Use this skill for literature-finding and paper-retrieval tasks of any kind, including clinical, biomedical, drug, gene, disease, and other life-science questions, whether the answer is a single paper or a full multi-paper set. The index is reached only through the `firecrawl_research_*` MCP tools or the `firecrawl research` CLI subcommands. Calling `firecrawl_search` with its `categories` option set to `[\"research\"]` is a different feature — it filters ordinary web search to research-affiliated websites (the list includes PubMed, bioRxiv, medRxiv, arXiv, and publisher sites) and returns page results from them, without querying the paper records in this index.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-scrape",
                "description": "Read a known webpage or execute a discovered workflow or data-provider capability. Use for page content or structured results once the URL or tool is selected.",
                "from": "firecrawl/skills"
            },
            {
                "name": "firecrawl-search",
                "description": "Find web sources with query-relevant page excerpts and optional full-page content, and discover workflows, data APIs, and indexes. Use for web research or finding structured records, listings, transcripts, and datasets. Supports semantic tool discovery, domain matching, and progressive catalogue browsing.",
                "from": "firecrawl/skills"
            }
        ]
    },
    {
        "name": "exa",
        "title": "Exa",
        "description": "Web search and page content",
        "category": "Search & docs",
        "author": "Exa",
        "version": "1.0.0",
        "docs": "https://docs.exa.ai/reference/exa-mcp",
        "keyUrl": "https://dashboard.exa.ai/api-keys",
        "secrets": [
            {
                "name": "EXA_API_KEY",
                "label": "Exa API key"
            }
        ],
        "mcpServers": {
            "exa": {
                "url": "https://mcp.exa.ai/mcp",
                "headers": {
                    "x-api-key": "${EXA_API_KEY}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "tavily",
        "title": "Tavily",
        "description": "Web search and extraction",
        "category": "Search & docs",
        "author": "Tavily",
        "version": "1.1.0",
        "docs": "https://docs.tavily.com/documentation/mcp",
        "keyUrl": "https://app.tavily.com",
        "secrets": [
            {
                "name": "TAVILY_API_KEY",
                "label": "Tavily API key"
            }
        ],
        "mcpServers": {
            "tavily": {
                "command": "npx",
                "args": [
                    "-y",
                    "tavily-mcp@latest"
                ]
            }
        },
        "skills": [
            {
                "name": "tavily-entity",
                "description": "Fill in a company, person, or organization for a CRM from the web, using Tavily, including a CSV of rows the user already has. Identifies the right entity when others share the name, then fills the fields from authoritative sources. Use when the user wants to enrich an account, a spreadsheet, or a pasted list of known names, or says \"enrich\", \"CRM\", or \"who is\". For discovering matches use tavily-list. For a deep comprehensive report use tavily-research.",
                "from": "tavily-ai/skills"
            },
            {
                "name": "tavily-list",
                "description": "Build a deduplicated table of matches for a set, using Tavily. The table is what search returned, not every match that exists. Use when the user wants a list, all of something, or a table with duplicates removed. Confirm the columns and a cap before searching. For one CRM record, or a CSV of rows they already have, use tavily-entity. For a deep comprehensive report use tavily-research.",
                "from": "tavily-ai/skills"
            },
            {
                "name": "tavily-monitor",
                "description": "Build a Tavily search or extraction that runs on a cadence, with a saved baseline. Search monitors set max_age_hours to the interval so a cached copy from before it is not returned. Use when the user wants to monitor, track, watch, or be alerted when something changes, or asks for a recurring check of a query or a page. For a deep comprehensive report use tavily-research. For a one-time lookup use tavily-search. For a one-time table use tavily-list.",
                "from": "tavily-ai/skills"
            },
            {
                "name": "tavily-research",
                "description": "Research a topic in depth with Tavily. Use this skill when a question needs many sources gathered and weighed together: analysing a market, policy, technology or trend, comparing options across several criteria, reviewing the literature, or any request to research, investigate or analyze something in depth. A single fact or answer to find, even one with many clues, is a tavily-search task. For one CRM record use tavily-entity, for a table of matches use tavily-list, and for a recurring check use tavily-monitor.",
                "from": "tavily-ai/skills"
            },
            {
                "name": "tavily-sdk",
                "description": "Build production-ready Tavily integrations with best practices baked in. Reference documentation for developers using coding assistants to implement web search, content extraction, crawling, and research in agentic workflows, RAG systems, or autonomous agents.",
                "from": "tavily-ai/skills"
            },
            {
                "name": "tavily-search",
                "description": "Use this skill whenever a task needs the web: searching for information, checking current facts or news, finding sources, reading a URL, finding a page on a site, or collecting many pages from a site. Use it for anything past your training data or anything the user wants verified online.",
                "from": "tavily-ai/skills"
            }
        ]
    },
    {
        "name": "perplexity",
        "title": "Perplexity",
        "description": "Web search and research",
        "category": "Search & docs",
        "author": "Perplexity",
        "version": "1.0.0",
        "docs": "https://docs.perplexity.ai/guides/mcp-server",
        "keyUrl": "https://console.perplexity.ai/project/keys",
        "secrets": [
            {
                "name": "PERPLEXITY_API_KEY",
                "label": "Perplexity API key"
            }
        ],
        "mcpServers": {
            "perplexity": {
                "url": "https://api.perplexity.ai/mcp",
                "headers": {
                    "Authorization": "Bearer ${PERPLEXITY_API_KEY}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "hugging-face",
        "title": "Hugging Face",
        "description": "Models, datasets and Spaces",
        "category": "AI & data",
        "author": "Hugging Face",
        "version": "1.0.0",
        "docs": "https://github.com/huggingface/hf-mcp-server",
        "keyUrl": "https://huggingface.co/settings/tokens",
        "secrets": [
            {
                "name": "HF_TOKEN",
                "label": "Hugging Face access token"
            }
        ],
        "mcpServers": {
            "hugging-face": {
                "url": "https://huggingface.co/mcp",
                "headers": {
                    "Authorization": "Bearer ${HF_TOKEN}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "intercom",
        "title": "Intercom",
        "description": "Conversations and contacts",
        "category": "Work & chat",
        "author": "Intercom",
        "version": "1.1.0",
        "docs": "https://developers.intercom.com/docs/guides/mcp",
        "keyUrl": "https://app.intercom.com/a/apps/_/developer-hub",
        "secrets": [
            {
                "name": "INTERCOM_ACCESS_TOKEN",
                "label": "Intercom access token"
            }
        ],
        "mcpServers": {
            "intercom": {
                "url": "https://mcp.intercom.com/mcp",
                "headers": {
                    "Authorization": "Bearer ${INTERCOM_ACCESS_TOKEN}"
                },
                "transport": "http"
            }
        },
        "skills": [
            {
                "name": "customer-360",
                "description": "Build a comprehensive customer profile from Intercom data, including conversation history, account context, and interaction timeline. Use when the user asks to \"look up a customer\", \"customer profile\", \"customer 360\", \"tell me about this customer\", \"summarize a customer's history\", or provides a customer email or company name and wants a full picture.",
                "userOnly": true,
                "from": "intercom/intercom-plugin"
            },
            {
                "name": "install-cli",
                "description": "Install and authenticate the Intercom CLI (`@intercom/cli`) — a command-line tool for managing Intercom workspaces, designed for both human operators and AI agents. Use when the user asks to \"install the Intercom CLI\", \"set up the intercom command\", \"install @intercom/cli\", or wants shell access to their Intercom workspace.",
                "userOnly": true,
                "from": "intercom/intercom-plugin"
            },
            {
                "name": "install-messenger",
                "description": "Install the Intercom Messenger on a website or web application with secure JWT-based identity verification. Generates backend and frontend code for React, Next.js, Vue.js, Angular, Ember, and plain JavaScript. Supports Node.js, Python (Flask/Django), PHP, and Ruby backends. Use when the user asks to \"install Intercom\", \"add the Intercom Messenger\", \"set up Intercom chat widget\", \"add customer chat to my website\", or \"integrate Intercom\".",
                "userOnly": true,
                "from": "intercom/intercom-plugin"
            },
            {
                "name": "intercom-analysis",
                "description": "Analyze Intercom conversations to identify support patterns, investigate customer issues, and look up contacts and companies. Use when the user asks to \"analyze conversations\", \"find support patterns\", \"search Intercom\", \"look up a customer\", \"investigate a customer issue\", \"check contact info\", or asks questions about their Intercom data.",
                "from": "intercom/intercom-plugin"
            }
        ]
    },
    {
        "name": "shopify",
        "title": "Shopify",
        "description": "Shopify dev docs and APIs",
        "category": "Payments",
        "author": "Shopify",
        "version": "1.0.0",
        "docs": "https://shopify.dev/docs/apps/build/devmcp",
        "mcpServers": {
            "shopify": {
                "command": "npx",
                "args": [
                    "-y",
                    "@shopify/dev-mcp@latest"
                ]
            }
        }
    },
    {
        "name": "paypal",
        "title": "PayPal",
        "description": "Orders, invoices and payments",
        "category": "Payments",
        "author": "PayPal",
        "version": "1.0.0",
        "docs": "https://developer.paypal.com/tools/mcp-server/",
        "keyUrl": "https://developer.paypal.com/dashboard/applications",
        "secrets": [
            {
                "name": "PAYPAL_ACCESS_TOKEN",
                "label": "PayPal REST access token"
            },
            {
                "name": "PAYPAL_ENVIRONMENT",
                "label": "SANDBOX or PRODUCTION",
                "setting": true
            }
        ],
        "mcpServers": {
            "paypal": {
                "command": "npx",
                "args": [
                    "-y",
                    "@paypal/mcp",
                    "--tools=all"
                ]
            }
        }
    },
    {
        "name": "resend",
        "title": "Resend",
        "description": "Send and manage email",
        "category": "Content & email",
        "author": "Resend",
        "version": "1.0.0",
        "docs": "https://resend.com/docs/knowledge-base/mcp-server",
        "keyUrl": "https://resend.com/api-keys",
        "secrets": [
            {
                "name": "RESEND_API_KEY",
                "label": "Resend API key"
            }
        ],
        "mcpServers": {
            "resend": {
                "url": "https://mcp.resend.com/mcp",
                "headers": {
                    "Authorization": "Bearer ${RESEND_API_KEY}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "sanity",
        "title": "Sanity",
        "description": "Content, schemas and queries",
        "category": "Content & email",
        "author": "Sanity",
        "version": "1.1.0",
        "docs": "https://www.sanity.io/docs/compute-and-ai/mcp-server",
        "keyUrl": "https://www.sanity.io/manage",
        "secrets": [
            {
                "name": "SANITY_API_TOKEN",
                "label": "Sanity API or personal token"
            }
        ],
        "mcpServers": {
            "sanity": {
                "url": "https://mcp.sanity.io",
                "headers": {
                    "Authorization": "Bearer ${SANITY_API_TOKEN}"
                },
                "transport": "http"
            }
        },
        "skills": [
            {
                "name": "content-experimentation-best-practices",
                "description": "Content experimentation and A/B testing guidance covering experiment design, hypotheses, metrics, sample size, statistical foundations, CMS-managed variants, and common analysis pitfalls. Use this skill when planning experiments, setting up variants, choosing success metrics, interpreting statistical results, or building experimentation workflows in a CMS or frontend stack.",
                "from": "sanity-io/agent-toolkit"
            },
            {
                "name": "content-modeling-best-practices",
                "description": "Structured content modeling guidance for schema design, content architecture, content reuse, references versus embedded objects, separation of concerns, and taxonomies across Sanity and other headless CMSes. Use this skill when designing or refactoring content types, deciding field shapes, debating reusable versus nested content, planning omnichannel content models, or reviewing whether a schema is too page-shaped or presentation-driven.",
                "from": "sanity-io/agent-toolkit"
            },
            {
                "name": "portable-text-conversion",
                "description": "Convert HTML and Markdown content into Portable Text blocks for Sanity. Use when migrating content from legacy CMSs, importing HTML or Markdown into Sanity, building content pipelines that ingest external content, converting rich text between formats, or programmatically creating Portable Text documents. Covers @portabletext/markdown (markdownToPortableText), @portabletext/block-tools (htmlToBlocks), custom deserializers, and the Portable Text specification for manual block construction.",
                "from": "sanity-io/agent-toolkit"
            },
            {
                "name": "portable-text-serialization",
                "description": "Render and serialize Portable Text to React, Svelte, Vue, Astro, HTML, Markdown, and plain text. Use when implementing Portable Text rendering in any frontend framework, building custom serializers for non-standard block types, converting Portable Text to HTML strings server-side, converting Portable Text to Markdown, extracting plain text from Portable Text, or troubleshooting rendering issues with marks, blocks, lists, or custom types.",
                "from": "sanity-io/agent-toolkit"
            },
            {
                "name": "sanity-best-practices",
                "description": "Sanity development best practices for schema design, GROQ queries, TypeGen, Visual Editing, images, Portable Text, Studio structure, localization, migrations, Sanity Functions, webhooks, Blueprints, and framework integrations such as Next.js, TanStack Start, Nuxt, Astro, Remix, SvelteKit, Angular, Hydrogen, the App SDK, and Studios or apps running in the Sanity Dashboard (defineApplication). Use this skill whenever starting a new Sanity project (with or without a Sanity account via sanity new / sanity.new), working with Sanity schemas, defineType or defineField, GROQ or defineQuery, content modeling, Presentation or preview setups, Sanity-powered frontend integrations, event-driven content automation, documentEventHandler, defineDocumentFunction, defineMediaLibraryAssetFunction, @sanity/functions, @sanity/blueprints, sanity.blueprint.ts, building links that open a document or field in Sanity Studio, minting or securing Sanity tokens, or when reviewing and fixing a Sanity codebase.",
                "from": "sanity-io/agent-toolkit"
            },
            {
                "name": "sanity-migration",
                "description": "Plans, implements, and reviews migrations from other CMSes and content systems into Sanity. Use when migrating or replatforming to Sanity from AEM, Adobe Experience Manager, Contentful, Strapi, Webflow, WordPress, Payload, Drupal, Markdown/MDX/frontmatter files, WXR/XML exports, CMS APIs, database dumps, static HTML, or when designing extraction, transformation, Portable Text conversion, asset migration, redirects, validation, and cutover workflows.",
                "from": "sanity-io/agent-toolkit"
            },
            {
                "name": "seo-aeo-best-practices",
                "description": "SEO and AEO best practices for metadata, Open Graph, sitemaps, robots.txt, hreflang, JSON-LD structured data, EEAT, and content optimized for search engines and AI answer surfaces. Use this skill when implementing page SEO, technical SEO, schema markup, international SEO, AI-overview readiness, or improving content for Google, ChatGPT, Perplexity, and similar assistants.",
                "from": "sanity-io/agent-toolkit"
            }
        ]
    },
    {
        "name": "digitalocean",
        "title": "DigitalOcean",
        "description": "Apps, droplets and databases",
        "category": "Cloud & deploys",
        "author": "DigitalOcean",
        "version": "1.0.0",
        "docs": "https://github.com/digitalocean-labs/mcp-digitalocean",
        "keyUrl": "https://cloud.digitalocean.com/account/api/tokens",
        "secrets": [
            {
                "name": "DIGITALOCEAN_API_TOKEN",
                "label": "DigitalOcean personal access token"
            }
        ],
        "mcpServers": {
            "digitalocean": {
                "url": "https://mcp.digitalocean.com/mcp",
                "headers": {
                    "Authorization": "Bearer ${DIGITALOCEAN_API_TOKEN}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "cockroachdb",
        "title": "CockroachDB",
        "description": "Clusters, schemas and SQL",
        "category": "Databases",
        "author": "Cockroach Labs",
        "version": "1.0.0",
        "docs": "https://docs.cockroachlabs.com/docs/cockroachcloud/connect-to-the-cockroachdb-cloud-mcp-server",
        "keyUrl": "https://cockroachlabs.cloud",
        "secrets": [
            {
                "name": "COCKROACHDB_API_KEY",
                "label": "Service account API key"
            },
            {
                "name": "COCKROACHDB_CLUSTER_ID",
                "label": "Cluster ID to scope to",
                "setting": true,
                "optional": true
            }
        ],
        "mcpServers": {
            "cockroachdb": {
                "url": "https://cockroachlabs.cloud/mcp",
                "headers": {
                    "Authorization": "Bearer ${COCKROACHDB_API_KEY}",
                    "mcp-cluster-id": "${COCKROACHDB_CLUSTER_ID}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "neo4j",
        "title": "Neo4j",
        "description": "Cypher graph queries",
        "category": "Databases",
        "author": "Neo4j (Labs, neo4j-contrib)",
        "version": "1.0.0",
        "docs": "https://github.com/neo4j-contrib/mcp-neo4j/tree/main/servers/mcp-neo4j-cypher",
        "secrets": [
            {
                "name": "NEO4J_URI",
                "label": "Neo4j bolt or neo4j+s URI",
                "setting": true
            },
            {
                "name": "NEO4J_USERNAME",
                "label": "Neo4j username",
                "setting": true
            },
            {
                "name": "NEO4J_PASSWORD",
                "label": "Neo4j password"
            },
            {
                "name": "NEO4J_DATABASE",
                "label": "Database name, default neo4j",
                "setting": true,
                "optional": true
            },
            {
                "name": "NEO4J_READ_ONLY",
                "label": "true for read-only queries",
                "setting": true,
                "optional": true
            }
        ],
        "mcpServers": {
            "neo4j": {
                "command": "uvx",
                "args": [
                    "mcp-neo4j-cypher",
                    "--transport",
                    "stdio"
                ]
            }
        }
    },
    {
        "name": "influxdb",
        "title": "InfluxDB",
        "description": "Time series queries",
        "category": "Databases",
        "author": "InfluxData",
        "version": "1.0.0",
        "docs": "https://github.com/influxdata/influxdb3_mcp_server",
        "secrets": [
            {
                "name": "INFLUX_DB_INSTANCE_URL",
                "label": "InfluxDB 3 instance URL",
                "setting": true
            },
            {
                "name": "INFLUX_DB_TOKEN",
                "label": "InfluxDB database token"
            },
            {
                "name": "INFLUX_DB_PRODUCT_TYPE",
                "label": "core, enterprise, cloud-serverless, cloud-dedicated, clustered",
                "setting": true
            },
            {
                "name": "INFLUX_DB_CLUSTER_ID",
                "label": "Cloud Dedicated cluster ID",
                "setting": true,
                "optional": true
            },
            {
                "name": "INFLUX_DB_ACCOUNT_ID",
                "label": "Cloud Dedicated account ID",
                "setting": true,
                "optional": true
            },
            {
                "name": "INFLUX_DB_MANAGEMENT_TOKEN",
                "label": "Management token (Dedicated/Clustered)",
                "optional": true
            }
        ],
        "mcpServers": {
            "influxdb": {
                "command": "npx",
                "args": [
                    "-y",
                    "@influxdata/influxdb3-mcp-server"
                ]
            }
        }
    },
    {
        "name": "appwrite",
        "title": "Appwrite",
        "description": "Databases, users and storage",
        "category": "Cloud & deploys",
        "author": "Appwrite",
        "version": "1.0.0",
        "docs": "https://appwrite.io/docs/advanced/self-hosting/mcp",
        "keyUrl": "https://cloud.appwrite.io/console",
        "secrets": [
            {
                "name": "APPWRITE_ENDPOINT",
                "label": "Appwrite API endpoint URL (/v1)",
                "setting": true
            },
            {
                "name": "APPWRITE_PROJECT_ID",
                "label": "Appwrite project ID",
                "setting": true
            },
            {
                "name": "APPWRITE_API_KEY",
                "label": "Appwrite project API key"
            }
        ],
        "mcpServers": {
            "appwrite": {
                "command": "uvx",
                "args": [
                    "mcp-server-appwrite"
                ]
            }
        }
    },
    {
        "name": "new-relic",
        "title": "New Relic",
        "description": "NRQL telemetry and alerts",
        "category": "Monitoring",
        "author": "New Relic",
        "version": "1.0.0",
        "docs": "https://docs.newrelic.com/docs/agentic-ai/mcp/setup/",
        "keyUrl": "https://one.newrelic.com/api-keys",
        "secrets": [
            {
                "name": "NEW_RELIC_API_KEY",
                "label": "New Relic user API key"
            }
        ],
        "mcpServers": {
            "new-relic": {
                "url": "https://mcp.newrelic.com/mcp/",
                "headers": {
                    "api-key": "${NEW_RELIC_API_KEY}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "dynatrace",
        "title": "Dynatrace",
        "description": "Logs, problems and DQL",
        "category": "Monitoring",
        "author": "Dynatrace",
        "version": "1.0.0",
        "docs": "https://docs.dynatrace.com/docs/shortlink/dynatrace-mcp-server",
        "secrets": [
            {
                "name": "DYNATRACE_ENV_HOST",
                "label": "Environment host, e.g. abc12345.apps.dynatrace.com",
                "setting": true
            },
            {
                "name": "DYNATRACE_PLATFORM_TOKEN",
                "label": "Dynatrace platform token"
            }
        ],
        "mcpServers": {
            "dynatrace": {
                "url": "https://${DYNATRACE_ENV_HOST}/platform-reserved/mcp-gateway/v0.1/servers/dynatrace-mcp/mcp",
                "headers": {
                    "Authorization": "Bearer ${DYNATRACE_PLATFORM_TOKEN}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "better-stack",
        "title": "Better Stack",
        "description": "Uptime, logs and incidents",
        "category": "Monitoring",
        "author": "Better Stack",
        "version": "1.0.0",
        "docs": "https://betterstack.com/docs/getting-started/integrations/mcp/",
        "secrets": [
            {
                "name": "BETTERSTACK_API_TOKEN",
                "label": "Better Stack API token"
            }
        ],
        "mcpServers": {
            "better-stack": {
                "url": "https://mcp.betterstack.com",
                "headers": {
                    "Authorization": "Bearer ${BETTERSTACK_API_TOKEN}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "rollbar",
        "title": "Rollbar",
        "description": "Errors and deploys",
        "category": "Monitoring",
        "author": "Rollbar",
        "version": "1.0.0",
        "docs": "https://github.com/rollbar/rollbar-mcp-server",
        "secrets": [
            {
                "name": "ROLLBAR_ACCESS_TOKEN",
                "label": "Rollbar project access token"
            }
        ],
        "mcpServers": {
            "rollbar": {
                "command": "npx",
                "args": [
                    "-y",
                    "@rollbar/mcp-server@latest"
                ]
            }
        }
    },
    {
        "name": "postman",
        "title": "Postman",
        "description": "Collections, APIs and tests",
        "category": "Code & CI",
        "author": "Postman",
        "version": "1.0.0",
        "docs": "https://github.com/postmanlabs/postman-mcp-server",
        "keyUrl": "https://postman.postman.co/settings/me/api-keys",
        "secrets": [
            {
                "name": "POSTMAN_API_KEY",
                "label": "Postman API key"
            }
        ],
        "mcpServers": {
            "postman": {
                "url": "https://mcp.postman.com/minimal",
                "headers": {
                    "Authorization": "Bearer ${POSTMAN_API_KEY}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "argo-cd",
        "title": "Argo CD",
        "description": "Applications and syncs",
        "category": "Cloud & deploys",
        "author": "Argo Project Labs",
        "version": "1.0.0",
        "docs": "https://github.com/argoproj-labs/mcp-for-argocd",
        "secrets": [
            {
                "name": "ARGOCD_BASE_URL",
                "label": "Argo CD server URL",
                "setting": true
            },
            {
                "name": "ARGOCD_API_TOKEN",
                "label": "Argo CD API token"
            }
        ],
        "mcpServers": {
            "argo-cd": {
                "command": "npx",
                "args": [
                    "-y",
                    "argocd-mcp@latest",
                    "stdio"
                ]
            }
        }
    },
    {
        "name": "wandb",
        "title": "Weights & Biases",
        "description": "Runs, metrics and reports",
        "category": "AI & data",
        "author": "Weights & Biases (CoreWeave)",
        "version": "1.0.0",
        "docs": "https://docs.coreweave.com/platform/mcp-server",
        "keyUrl": "https://wandb.ai/authorize",
        "secrets": [
            {
                "name": "WANDB_API_KEY",
                "label": "W&B API key"
            }
        ],
        "mcpServers": {
            "wandb": {
                "url": "https://mcp.withwandb.com/mcp",
                "headers": {
                    "Authorization": "Bearer ${WANDB_API_KEY}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "replicate",
        "title": "Replicate",
        "description": "Run AI models",
        "category": "AI & data",
        "author": "Replicate",
        "version": "1.0.0",
        "docs": "https://replicate.com/docs/reference/mcp",
        "keyUrl": "https://replicate.com/account/api-tokens",
        "secrets": [
            {
                "name": "REPLICATE_API_TOKEN",
                "label": "Replicate API token"
            }
        ],
        "mcpServers": {
            "replicate": {
                "command": "npx",
                "args": [
                    "-y",
                    "replicate-mcp"
                ]
            }
        }
    },
    {
        "name": "adyen",
        "title": "Adyen",
        "description": "Payments and payment links",
        "category": "Payments",
        "author": "Adyen",
        "version": "1.0.0",
        "docs": "https://github.com/Adyen/adyen-mcp",
        "keyUrl": "https://ca-test.adyen.com/",
        "secrets": [
            {
                "name": "ADYEN_API_KEY",
                "label": "Adyen API key (test)"
            }
        ],
        "mcpServers": {
            "adyen": {
                "command": "npx",
                "args": [
                    "-y",
                    "@adyen/mcp",
                    "--env=TEST"
                ]
            }
        }
    },
    {
        "name": "mailgun",
        "title": "Mailgun",
        "description": "Send email and stats",
        "category": "Content & email",
        "author": "Mailgun",
        "version": "1.0.0",
        "docs": "https://github.com/mailgun/mailgun-mcp-server",
        "keyUrl": "https://app.mailgun.com/settings/api_security",
        "secrets": [
            {
                "name": "MAILGUN_API_KEY",
                "label": "Mailgun API key"
            },
            {
                "name": "MAILGUN_API_REGION",
                "label": "Region: us or eu",
                "setting": true,
                "optional": true
            }
        ],
        "mcpServers": {
            "mailgun": {
                "command": "npx",
                "args": [
                    "-y",
                    "@mailgun/mcp-server"
                ]
            }
        }
    },
    {
        "name": "contentful",
        "title": "Contentful",
        "description": "Entries, assets and content types",
        "category": "Content & email",
        "author": "Contentful",
        "version": "1.0.0",
        "docs": "https://github.com/contentful/contentful-mcp-server",
        "keyUrl": "https://app.contentful.com/account/profile/cma_tokens",
        "secrets": [
            {
                "name": "CONTENTFUL_MANAGEMENT_ACCESS_TOKEN",
                "label": "Contentful management (CMA) token"
            },
            {
                "name": "CONTENTFUL_SPACE_ID",
                "label": "Contentful space ID",
                "setting": true
            },
            {
                "name": "CONTENTFUL_ENVIRONMENT_ID",
                "label": "Environment, default master",
                "setting": true,
                "optional": true
            },
            {
                "name": "CONTENTFUL_HOST",
                "label": "API host, default api.contentful.com",
                "setting": true,
                "optional": true
            }
        ],
        "mcpServers": {
            "contentful": {
                "command": "npx",
                "args": [
                    "-y",
                    "@contentful/mcp-server"
                ],
                "env": {
                    "SPACE_ID": "${CONTENTFUL_SPACE_ID}",
                    "ENVIRONMENT_ID": "${CONTENTFUL_ENVIRONMENT_ID}"
                }
            }
        }
    },
    {
        "name": "cloudinary",
        "title": "Cloudinary",
        "description": "Images, video and assets",
        "category": "Content & email",
        "author": "Cloudinary",
        "version": "1.0.0",
        "docs": "https://cloudinary.com/documentation/cloudinary_llm_mcp",
        "keyUrl": "https://console.cloudinary.com/settings/api-keys",
        "secrets": [
            {
                "name": "CLOUDINARY_CLOUD_NAME",
                "label": "Cloudinary cloud name",
                "setting": true
            },
            {
                "name": "CLOUDINARY_API_KEY",
                "label": "Cloudinary API key"
            },
            {
                "name": "CLOUDINARY_API_SECRET",
                "label": "Cloudinary API secret"
            }
        ],
        "mcpServers": {
            "cloudinary": {
                "command": "npx",
                "args": [
                    "-y",
                    "--package",
                    "@cloudinary/asset-management-mcp",
                    "--",
                    "mcp",
                    "start"
                ]
            }
        }
    },
    {
        "name": "google-maps",
        "title": "Google Maps",
        "description": "Places, routes and geocoding",
        "category": "AI & data",
        "author": "Google",
        "version": "1.0.0",
        "docs": "https://developers.google.com/maps/ai/grounding-lite",
        "keyUrl": "https://console.cloud.google.com/google/maps-apis/credentials",
        "secrets": [
            {
                "name": "GOOGLE_MAPS_API_KEY",
                "label": "Google Maps Platform API key"
            }
        ],
        "mcpServers": {
            "google-maps": {
                "url": "https://mapstools.googleapis.com/mcp",
                "headers": {
                    "X-Goog-Api-Key": "${GOOGLE_MAPS_API_KEY}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "axiom",
        "title": "Axiom",
        "description": "Logs, traces and APL queries",
        "category": "Monitoring",
        "author": "Axiom",
        "version": "1.0.0",
        "docs": "https://axiom.co/docs/console/intelligence/mcp-server",
        "keyUrl": "https://axiom.co/docs/reference/tokens",
        "secrets": [
            {
                "name": "AXIOM_TOKEN",
                "label": "Axiom API or personal token"
            },
            {
                "name": "AXIOM_ORG_ID",
                "label": "Axiom organization ID",
                "setting": true
            }
        ],
        "mcpServers": {
            "axiom": {
                "url": "https://mcp.axiom.co/mcp",
                "headers": {
                    "Authorization": "Bearer ${AXIOM_TOKEN}",
                    "x-axiom-org-id": "${AXIOM_ORG_ID}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "chronosphere",
        "title": "Chronosphere",
        "description": "Metrics, logs and traces",
        "category": "Monitoring",
        "author": "Chronosphere (Palo Alto Networks)",
        "version": "1.0.0",
        "docs": "https://docs-xcor.paloaltonetworks.com/integrate/mcp-server/authenticate",
        "secrets": [
            {
                "name": "CHRONOSPHERE_TENANT",
                "label": "Chronosphere tenant name",
                "setting": true
            },
            {
                "name": "CHRONOSPHERE_API_TOKEN",
                "label": "Chronosphere API token"
            }
        ],
        "mcpServers": {
            "chronosphere": {
                "url": "https://${CHRONOSPHERE_TENANT}.chronosphere.io/api/mcp/mcp",
                "headers": {
                    "Authorization": "Bearer ${CHRONOSPHERE_API_TOKEN}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "corridor",
        "title": "Corridor",
        "description": "Code security guardrails",
        "category": "Code & CI",
        "author": "Corridor",
        "version": "1.0.0",
        "docs": "https://docs.corridor.dev/ide-setup/custom-mcp-servers.md",
        "keyUrl": "https://app.corridor.dev/settings",
        "secrets": [
            {
                "name": "CORRIDOR_API_TOKEN",
                "label": "Corridor API token"
            }
        ],
        "mcpServers": {
            "corridor": {
                "url": "https://app.corridor.dev/api/mcp",
                "headers": {
                    "Authorization": "Bearer ${CORRIDOR_API_TOKEN}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "dbt",
        "title": "dbt",
        "description": "Models, jobs and semantic layer",
        "category": "AI & data",
        "author": "dbt Labs",
        "version": "1.0.0",
        "docs": "https://docs.getdbt.com/docs/dbt-ai/setup-remote-mcp",
        "keyUrl": "https://docs.getdbt.com/docs/dbt-apis/user-tokens",
        "secrets": [
            {
                "name": "DBT_HOST",
                "label": "dbt platform host, e.g. cloud.getdbt.com",
                "setting": true
            },
            {
                "name": "DBT_TOKEN",
                "label": "dbt personal or service token"
            },
            {
                "name": "DBT_PROD_ENV_ID",
                "label": "Production environment ID (number)",
                "setting": true
            }
        ],
        "mcpServers": {
            "dbt": {
                "url": "https://${DBT_HOST}/api/ai/v1/mcp/",
                "headers": {
                    "Authorization": "Token ${DBT_TOKEN}",
                    "x-dbt-prod-environment-id": "${DBT_PROD_ENV_ID}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "elastic",
        "title": "Elastic",
        "description": "Kibana search and analytics",
        "category": "Monitoring",
        "author": "Elastic",
        "version": "1.0.0",
        "docs": "https://www.elastic.co/docs/explore-analyze/ai-features/agent-builder/mcp-server",
        "keyUrl": "https://www.elastic.co/docs/explore-analyze/ai-features/agent-builder/api-keys",
        "secrets": [
            {
                "name": "KIBANA_URL",
                "label": "Kibana URL with https://",
                "setting": true
            },
            {
                "name": "ELASTIC_API_KEY",
                "label": "Elastic API key (encoded)"
            }
        ],
        "mcpServers": {
            "elastic": {
                "url": "${KIBANA_URL}/api/agent_builder/mcp",
                "headers": {
                    "Authorization": "ApiKey ${ELASTIC_API_KEY}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "heroku",
        "title": "Heroku",
        "description": "Apps, dynos and logs",
        "category": "Cloud & deploys",
        "author": "Heroku (Salesforce)",
        "version": "1.0.0",
        "docs": "https://github.com/heroku/heroku-mcp-server",
        "keyUrl": "https://dashboard.heroku.com/account/applications",
        "secrets": [
            {
                "name": "HEROKU_API_KEY",
                "label": "Heroku authorization token"
            }
        ],
        "mcpServers": {
            "heroku": {
                "command": "npx",
                "args": [
                    "-y",
                    "@heroku/mcp-server"
                ]
            }
        }
    },
    {
        "name": "hubspot",
        "title": "HubSpot",
        "description": "CRM records, notes and tasks",
        "category": "Work & chat",
        "author": "HubSpot",
        "version": "1.0.0",
        "docs": "https://www.npmjs.com/package/@hubspot/mcp-server",
        "keyUrl": "https://app.hubspot.com/private-apps/",
        "secrets": [
            {
                "name": "HUBSPOT_PRIVATE_APP_TOKEN",
                "label": "HubSpot private app token"
            }
        ],
        "mcpServers": {
            "hubspot": {
                "command": "npx",
                "args": [
                    "-y",
                    "@hubspot/mcp-server"
                ],
                "env": {
                    "PRIVATE_APP_ACCESS_TOKEN": "${HUBSPOT_PRIVATE_APP_TOKEN}"
                }
            }
        }
    },
    {
        "name": "metabase",
        "title": "Metabase",
        "description": "BI questions and dashboards",
        "category": "AI & data",
        "author": "Cognition (community, not Metabase)",
        "version": "1.0.0",
        "docs": "https://www.npmjs.com/package/@cognitionai/metabase-mcp-server",
        "keyUrl": "https://www.metabase.com/docs/latest/people-and-groups/api-keys",
        "secrets": [
            {
                "name": "METABASE_URL",
                "label": "Metabase instance URL",
                "setting": true
            },
            {
                "name": "METABASE_API_KEY",
                "label": "Metabase API key"
            }
        ],
        "mcpServers": {
            "metabase": {
                "command": "npx",
                "args": [
                    "-y",
                    "@cognitionai/metabase-mcp-server"
                ]
            }
        }
    },
    {
        "name": "parallel",
        "title": "Parallel",
        "description": "Web search and research",
        "category": "Search & docs",
        "author": "Parallel",
        "version": "1.0.0",
        "docs": "https://docs.parallel.ai/integrations/mcp/search-mcp",
        "keyUrl": "https://platform.parallel.ai",
        "secrets": [
            {
                "name": "PARALLEL_API_KEY",
                "label": "Parallel API key"
            }
        ],
        "mcpServers": {
            "parallel": {
                "url": "https://search.parallel.ai/mcp",
                "headers": {
                    "Authorization": "Bearer ${PARALLEL_API_KEY}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "ref",
        "title": "Ref",
        "description": "Docs search with less context",
        "category": "Search & docs",
        "author": "Ref",
        "version": "1.0.0",
        "docs": "https://github.com/ref-tools/ref-tools-mcp",
        "keyUrl": "https://ref.tools",
        "secrets": [
            {
                "name": "REF_API_KEY",
                "label": "Ref API key"
            }
        ],
        "mcpServers": {
            "ref": {
                "url": "https://api.ref.tools/mcp",
                "headers": {
                    "x-ref-api-key": "${REF_API_KEY}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "splunk",
        "title": "Splunk",
        "description": "SPL searches and indexes",
        "category": "Monitoring",
        "author": "Splunk (Cisco)",
        "version": "1.0.0",
        "docs": "https://help.splunk.com/en/splunk-cloud-platform/mcp-server-for-splunk-platform/1.1/connecting-to-the-mcp-server-and-settings",
        "secrets": [
            {
                "name": "SPLUNK_MCP_URL",
                "label": "MCP endpoint from Splunk app",
                "setting": true
            },
            {
                "name": "SPLUNK_MCP_TOKEN",
                "label": "Splunk MCP encrypted token"
            }
        ],
        "mcpServers": {
            "splunk": {
                "url": "${SPLUNK_MCP_URL}",
                "headers": {
                    "Authorization": "Bearer ${SPLUNK_MCP_TOKEN}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "square",
        "title": "Square",
        "description": "Payments, orders and inventory",
        "category": "Payments",
        "author": "Square (Block)",
        "version": "1.0.0",
        "docs": "https://developer.squareup.com/docs/mcp",
        "keyUrl": "https://developer.squareup.com/apps",
        "secrets": [
            {
                "name": "SQUARE_ACCESS_TOKEN",
                "label": "Square access token"
            },
            {
                "name": "SQUARE_SANDBOX",
                "label": "Set true for sandbox",
                "setting": true,
                "optional": true
            }
        ],
        "mcpServers": {
            "square": {
                "command": "npx",
                "args": [
                    "-y",
                    "square-mcp-server",
                    "start"
                ],
                "env": {
                    "ACCESS_TOKEN": "${SQUARE_ACCESS_TOKEN}",
                    "SANDBOX": "${SQUARE_SANDBOX}"
                }
            }
        }
    },
    {
        "name": "zapier",
        "title": "Zapier",
        "description": "Actions across 8,000 apps",
        "category": "Work & chat",
        "author": "Zapier",
        "version": "1.0.0",
        "docs": "https://docs.zapier.com/mcp/get-started/connect/other.md",
        "keyUrl": "https://mcp.zapier.com",
        "secrets": [
            {
                "name": "ZAPIER_MCP_TOKEN",
                "label": "Zapier MCP connection token"
            }
        ],
        "mcpServers": {
            "zapier": {
                "url": "https://mcp.zapier.com/api/v1/connect",
                "headers": {
                    "Authorization": "Bearer ${ZAPIER_MCP_TOKEN}"
                },
                "transport": "http"
            }
        }
    },
    {
        "name": "aws-lambda",
        "title": "AWS Lambda",
        "description": "Run Lambda functions as tools",
        "category": "Cloud & deploys",
        "author": "AWS Labs",
        "version": "1.0.0",
        "docs": "https://github.com/awslabs/mcp/tree/main/src/lambda-tool-mcp-server",
        "keyUrl": "https://console.aws.amazon.com/iam/home#/security_credentials",
        "secrets": [
            {
                "name": "AWS_ACCESS_KEY_ID",
                "label": "AWS access key ID"
            },
            {
                "name": "AWS_SECRET_ACCESS_KEY",
                "label": "AWS secret access key"
            },
            {
                "name": "AWS_REGION",
                "label": "AWS region, e.g. us-east-1",
                "setting": true
            },
            {
                "name": "AWS_SESSION_TOKEN",
                "label": "Session token for temporary credentials",
                "optional": true
            }
        ],
        "mcpServers": {
            "aws-lambda": {
                "command": "uvx",
                "args": [
                    "awslabs.lambda-tool-mcp-server@latest"
                ]
            }
        }
    },
    {
        "name": "aws-dynamodb",
        "title": "Amazon DynamoDB",
        "description": "DynamoDB data modelling",
        "category": "Databases",
        "author": "AWS Labs",
        "version": "1.0.0",
        "docs": "https://github.com/awslabs/mcp/tree/main/src/dynamodb-mcp-server",
        "keyUrl": "https://console.aws.amazon.com/iam/home#/security_credentials",
        "secrets": [
            {
                "name": "AWS_ACCESS_KEY_ID",
                "label": "AWS access key ID"
            },
            {
                "name": "AWS_SECRET_ACCESS_KEY",
                "label": "AWS secret access key"
            },
            {
                "name": "AWS_REGION",
                "label": "AWS region, e.g. us-east-1",
                "setting": true
            },
            {
                "name": "AWS_SESSION_TOKEN",
                "label": "Session token for temporary credentials",
                "optional": true
            }
        ],
        "mcpServers": {
            "aws-dynamodb": {
                "command": "uvx",
                "args": [
                    "awslabs.dynamodb-mcp-server@latest"
                ]
            }
        }
    },
    {
        "name": "architecture",
        "title": "Architecture",
        "description": "Deep modules and a shared language",
        "category": "Skills",
        "author": "December",
        "version": "1.0.0",
        "docs": "https://trydecember.com/docs/skills/",
        "mcpServers": {},
        "skills": [
            {
                "name": "codebase-design",
                "description": "Shared vocabulary for designing deep modules. Use when the user wants to design or improve a module's interface, find deepening opportunities, decide where a seam goes, make code more testable or AI-navigable, or when another skill needs the deep-module vocabulary.",
                "from": "mattpocock/skills"
            },
            {
                "name": "domain-modeling",
                "description": "Build and sharpen a project's domain model. Use when discussing codebase terminology, writing or editing a GLOSSARY.md, or recording or editing an ADR.",
                "from": "mattpocock/skills"
            },
            {
                "name": "grill-with-docs",
                "description": "A relentless interview to sharpen a plan or design, which also creates docs (ADR's and glossary) as we go.",
                "userOnly": true,
                "from": "mattpocock/skills"
            },
            {
                "name": "grilling",
                "description": "Grill the user relentlessly about a plan, decision, or idea. Use when the user wants to stress-test their thinking, or uses any 'grill' trigger phrases.",
                "from": "mattpocock/skills"
            },
            {
                "name": "improve-codebase-architecture",
                "description": "Scan a codebase for deepening opportunities, present them as a visual HTML report, then grill through whichever one you pick.",
                "userOnly": true,
                "from": "mattpocock/skills"
            }
        ]
    },
    {
        "name": "builders",
        "title": "Builders",
        "description": "Make skills and improve them",
        "category": "Skills",
        "author": "December",
        "version": "1.1.0",
        "docs": "https://trydecember.com/docs/skills/",
        "mcpServers": {},
        "skills": [
            {
                "name": "create-skill",
                "description": "Writes a new skill, or improves one that does not work well. Use when the user wants to create, edit, test or fix a skill or a SKILL.md, or wants an agent to always do a task in a certain way."
            },
            {
                "name": "retro",
                "description": "Conduct a retrospective on a coding session.",
                "userOnly": true,
                "from": "mattpocock/skills"
            },
            {
                "name": "writing-for-agents",
                "description": "Writing documents for agents. Use when creating or editing skills, or modifying AGENTS.md or CLAUDE.md.",
                "from": "mattpocock/skills"
            }
        ]
    },
    {
        "name": "code-quality",
        "title": "Code quality",
        "description": "Refactor, explain and security review",
        "category": "Skills",
        "author": "December",
        "version": "1.1.0",
        "docs": "https://trydecember.com/docs/skills/",
        "mcpServers": {},
        "skills": [
            {
                "name": "explain",
                "description": "Explains how a piece of code or a system works, with real files and one example followed from start to end. Use when the user asks how something works, why it is built this way, where something happens, or is new to a code base."
            },
            {
                "name": "git-guardrails",
                "description": "Installs a hook that stops an agent before it runs a Git command that destroys work, such as a force push, reset --hard or clean -f. Use when the user wants to protect a repository from agents, wants to block git push, or lost work because an agent threw it away."
            },
            {
                "name": "refactor",
                "description": "Makes code simpler without changing what it does. Use when the user asks to refactor, clean up, simplify, split or rename code, or when code must change shape before a feature fits."
            },
            {
                "name": "security-review",
                "description": "Looks for ways that someone could misuse the code: missing permission checks, injection, leaked secrets, unsafe files and links. Use when the user asks for a security review or audit, or when a change touches sign-in, permissions, payments, uploads, webhooks or personal data."
            },
            {
                "name": "write-agents-md",
                "description": "Writes or trims AGENTS.md (or CLAUDE.md) so coding agents work well in a repository. Use when the user wants to set up a repository for agents, has no AGENTS.md, or says that agents keep making the same mistake."
            }
        ]
    },
    {
        "name": "docx",
        "title": "Word",
        "description": "Make and edit Word documents",
        "category": "Documents",
        "author": "Anthropic",
        "version": "1.0.0",
        "docs": "https://github.com/anthropics/skills",
        "mcpServers": {},
        "skills": [
            {
                "name": "docx",
                "description": "Use this skill whenever the user wants to create, read, edit, or manipulate Word documents (.docx files) or Word templates (.dotx files). Triggers include: any mention of 'Word doc', 'word document', '.docx', '.dotx', or requests to produce professional documents with formatting like tables of contents, headings, page numbers, or letterheads. Also use when extracting or reorganizing content from .docx or .dotx files, inserting or replacing images in documents, performing find-and-replace in Word files, working with tracked changes or comments, or converting content into a polished Word document. If the user asks for a 'report', 'memo', 'letter', 'template', or similar deliverable as a Word or .docx file, use this skill. Do NOT use for PDFs, spreadsheets, Google Docs, or general coding tasks unrelated to document generation."
            }
        ],
        "remote": {
            "repo": "anthropics/skills",
            "sha": "719bc4d770751e89b8937629f83a2f87bcdef070",
            "skills": [
                "skills/docx"
            ]
        }
    },
    {
        "name": "frontend",
        "title": "Frontend",
        "description": "Design, browser tests, accessibility",
        "category": "Skills",
        "author": "December",
        "version": "1.0.1",
        "docs": "https://trydecember.com/docs/skills/",
        "mcpServers": {},
        "skills": [
            {
                "name": "accessibility-check",
                "description": "Finds and fixes what stops people with a keyboard, a screen reader or low vision from using a page. Use when the user asks about accessibility, a11y, WCAG, contrast, focus or screen readers, or when building forms, dialogs and menus."
            },
            {
                "name": "frontend-design",
                "description": "Guidance for distinctive, intentional visual design when building new UI or reshaping an existing one. Helps with aesthetic direction, typography, and making choices that don't read as templated defaults.",
                "from": "anthropics/skills"
            },
            {
                "name": "test-web-app",
                "description": "Checks a running web app in a real browser: clicks through it, reads the console and takes pictures. Use when a page or a flow must be checked, when a UI bug must be reproduced, or after changing anything a user can see."
            },
            {
                "name": "theme-factory",
                "description": "Toolkit for styling artifacts with a theme. These artifacts can be slides, docs, reportings, HTML landing pages, etc. There are 10 pre-set themes with colors/fonts that you can apply to any artifact that has been creating, or can generate a new theme on-the-fly.",
                "from": "anthropics/skills"
            }
        ]
    },
    {
        "name": "mattpocock-skills",
        "title": "Matt Pocock's skills",
        "description": "Skills for real engineering",
        "category": "Skills",
        "author": "Matt Pocock",
        "version": "1.3.2",
        "docs": "https://github.com/mattpocock/skills",
        "mcpServers": {},
        "skills": [
            {
                "name": "ask-matt",
                "description": "Ask which skill or flow fits your situation. A router over the skills in this repo.",
                "userOnly": true
            },
            {
                "name": "diagnosing-bugs",
                "description": "Diagnosis loop for hard bugs and performance regressions. Use when the user says \"diagnose\"/\"debug this\", or reports something broken/throwing/failing/slow."
            },
            {
                "name": "grill-with-docs",
                "description": "A relentless interview to sharpen a plan or design, which also creates docs (ADR's and glossary) as we go.",
                "userOnly": true
            },
            {
                "name": "triage",
                "description": "Move issues and external PRs through a state machine of triage roles, categorise, verify, grill if needed, and write agent-ready briefs.",
                "userOnly": true
            },
            {
                "name": "improve-codebase-architecture",
                "description": "Scan a codebase for deepening opportunities, present them as a visual HTML report, then grill through whichever one you pick.",
                "userOnly": true
            },
            {
                "name": "setup-matt-pocock-skills",
                "description": "Configure this repo for the engineering skills: set up its issue tracker, triage label vocabulary, and domain doc layout. Run once before first use of the other engineering skills.",
                "userOnly": true
            },
            {
                "name": "tdd",
                "description": "Test-driven development. Use when the user wants to build features or fix bugs test-first, mentions \"red-green-refactor\", or wants integration tests."
            },
            {
                "name": "to-spec",
                "description": "Turn the current conversation into a spec and publish it to the project issue tracker: no interview, just synthesis of what you've already discussed.",
                "userOnly": true
            },
            {
                "name": "to-tickets",
                "description": "Break a plan, spec, or the current conversation into a set of tracer-bullet tickets, each declaring its blocking edges, published to the configured tracker (edges as text in one file per ticket locally, or native blocking links on a real tracker).",
                "userOnly": true
            },
            {
                "name": "wayfinder",
                "description": "Plan a huge chunk of work (more than one agent session can hold) as a shared map of decision tickets on your issue tracker, and resolve them one at a time until the way to the destination is clear.",
                "userOnly": true
            },
            {
                "name": "implement",
                "description": "Implement a piece of work based on a spec or set of tickets.",
                "userOnly": true
            },
            {
                "name": "implement-spec",
                "description": "Implement the result of /to-spec and /to-tickets in code.",
                "userOnly": true
            },
            {
                "name": "prototype",
                "description": "Build a throwaway prototype to answer a design question. Use when the user wants to sanity-check whether a state model or logic feels right, or explore what a UI should look like."
            },
            {
                "name": "research",
                "description": "Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the repo. Use when the user wants a topic researched, docs or API facts gathered, or reading legwork delegated to a background agent."
            },
            {
                "name": "domain-modeling",
                "description": "Build and sharpen a project's domain model. Use when discussing codebase terminology, writing or editing a GLOSSARY.md, or recording or editing an ADR."
            },
            {
                "name": "codebase-design",
                "description": "Shared vocabulary for designing deep modules. Use when the user wants to design or improve a module's interface, find deepening opportunities, decide where a seam goes, make code more testable or AI-navigable, or when another skill needs the deep-module vocabulary."
            },
            {
                "name": "code-review",
                "description": "Review the changes since a fixed point (commit, branch, tag, or merge-base) along two axes: Standards (does the code follow this repo's documented coding standards?) and Spec (does the code match what the originating issue/spec asked for?). Runs both reviews in parallel sub-agents and reports them side by side. Use when the user wants to review a branch, a PR, work-in-progress changes, or asks to \\\"review since X\\\"."
            },
            {
                "name": "pr",
                "description": "Use when writing a PR body."
            },
            {
                "name": "retro",
                "description": "Conduct a retrospective on a coding session.",
                "userOnly": true
            },
            {
                "name": "wizard",
                "description": "Generate an interactive bash wizard that walks a human through steps only they can perform. Use when provisioning infrastructure, setting up credentials or CI secrets, walking an unfamiliar third-party dashboard, or running a one-off migration or cutover. Don't invoke this for steps the agent can perform itself."
            },
            {
                "name": "grill-me",
                "description": "A relentless interview to sharpen a plan or design.",
                "userOnly": true
            },
            {
                "name": "grilling",
                "description": "Grill the user relentlessly about a plan, decision, or idea. Use when the user wants to stress-test their thinking, or uses any 'grill' trigger phrases."
            },
            {
                "name": "handoff",
                "description": "Compact the current conversation into a handoff document for another agent to pick up.",
                "userOnly": true
            },
            {
                "name": "teach",
                "description": "Teach the user a new skill or concept, within this workspace.",
                "userOnly": true
            },
            {
                "name": "to-questionnaire",
                "description": "Turn a decision you can't fully answer into a questionnaire for someone else to fill in.",
                "userOnly": true
            },
            {
                "name": "wait-what",
                "description": "Stop. That last message did not land: re-pitch it.",
                "userOnly": true
            },
            {
                "name": "writing-for-agents",
                "description": "Writing documents for agents. Use when creating or editing skills, or modifying AGENTS.md or CLAUDE.md."
            }
        ],
        "remote": {
            "repo": "mattpocock/skills",
            "sha": "688f28b1fffc493a91d0d92f4a41ec1a8a853194",
            "skills": [
                "skills/engineering/ask-matt",
                "skills/engineering/diagnosing-bugs",
                "skills/engineering/grill-with-docs",
                "skills/engineering/triage",
                "skills/engineering/improve-codebase-architecture",
                "skills/engineering/setup-matt-pocock-skills",
                "skills/engineering/tdd",
                "skills/engineering/to-spec",
                "skills/engineering/to-tickets",
                "skills/engineering/wayfinder",
                "skills/engineering/implement",
                "skills/engineering/implement-spec",
                "skills/engineering/prototype",
                "skills/engineering/research",
                "skills/engineering/domain-modeling",
                "skills/engineering/codebase-design",
                "skills/engineering/code-review",
                "skills/engineering/pr",
                "skills/engineering/retro",
                "skills/engineering/wizard",
                "skills/productivity/grill-me",
                "skills/productivity/grilling",
                "skills/productivity/handoff",
                "skills/productivity/teach",
                "skills/productivity/to-questionnaire",
                "skills/productivity/wait-what",
                "skills/productivity/writing-for-agents"
            ]
        }
    },
    {
        "name": "pdf",
        "title": "PDF",
        "description": "Read, make, merge and fill PDF files",
        "category": "Documents",
        "author": "Anthropic",
        "version": "1.0.0",
        "docs": "https://github.com/anthropics/skills",
        "mcpServers": {},
        "skills": [
            {
                "name": "pdf",
                "description": "Use this skill whenever the user wants to do anything with PDF files. This includes reading or extracting text/tables from PDFs, combining or merging multiple PDFs into one, splitting PDFs apart, rotating pages, adding watermarks, creating new PDFs, filling PDF forms, encrypting/decrypting PDFs, extracting images, and OCR on scanned PDFs to make them searchable. If the user mentions a .pdf file or asks to produce one, use this skill."
            }
        ],
        "remote": {
            "repo": "anthropics/skills",
            "sha": "719bc4d770751e89b8937629f83a2f87bcdef070",
            "skills": [
                "skills/pdf"
            ]
        }
    },
    {
        "name": "planning",
        "title": "Planning",
        "description": "From an idea to a spec and tickets",
        "category": "Skills",
        "author": "December",
        "version": "1.0.0",
        "docs": "https://trydecember.com/docs/skills/",
        "mcpServers": {},
        "skills": [
            {
                "name": "grill-me",
                "description": "Interviews the user about an idea until the hard decisions are made. Use when the user asks to be grilled or questioned, wants to test a plan, or has an idea that is still vague.",
                "userOnly": true
            },
            {
                "name": "handoff",
                "description": "Writes down where the work stands, so another agent or person can go on without this conversation. Use when the user asks for a handoff, wants to continue later or somewhere else, or moves the work to someone else.",
                "userOnly": true
            },
            {
                "name": "implement",
                "description": "Builds an agreed ticket, spec or plan from start to finish, one checked step at a time. Use when the user points at a ticket, an issue, a spec or a plan and asks to build it."
            },
            {
                "name": "prototype",
                "description": "Build a throwaway prototype to answer a design question. Use when the user wants to sanity-check whether a state model or logic feels right, or explore what a UI should look like.",
                "from": "mattpocock/skills"
            },
            {
                "name": "research",
                "description": "Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the repo. Use when the user wants a topic researched, docs or API facts gathered, or reading legwork delegated to a background agent.",
                "from": "mattpocock/skills"
            },
            {
                "name": "to-spec",
                "description": "Turns the conversation into a written spec that someone else could build from. Use when the user asks for a spec, a PRD or a design document, or wants what was discussed written down before the work starts.",
                "userOnly": true
            },
            {
                "name": "to-tickets",
                "description": "Breaks a spec, a plan or a conversation into small tickets that can be built one by one. Use when the user asks for tickets, issues or tasks from a larger piece of work.",
                "userOnly": true
            }
        ]
    },
    {
        "name": "pptx",
        "title": "PowerPoint",
        "description": "Make and edit slide decks",
        "category": "Documents",
        "author": "Anthropic",
        "version": "1.0.0",
        "docs": "https://github.com/anthropics/skills",
        "mcpServers": {},
        "skills": [
            {
                "name": "pptx",
                "description": "Use this skill any time a .pptx or .potx file is involved in any way — as input, output, or both. This includes: creating slide decks, pitch decks, or presentations; reading, parsing, or extracting text from any .pptx or .potx file (even if the extracted content will be used elsewhere, like in an email or summary); editing, modifying, or updating existing presentations; combining or splitting slide files; working with templates (.potx), layouts, speaker notes, or comments. Trigger whenever the user mentions \\\"deck,\\\" \\\"slides,\\\" \\\"presentation,\\\" or references a .pptx or .potx filename, regardless of what they plan to do with the content afterward. If a .pptx or .potx file needs to be opened, created, or touched, use this skill."
            }
        ],
        "remote": {
            "repo": "anthropics/skills",
            "sha": "719bc4d770751e89b8937629f83a2f87bcdef070",
            "skills": [
                "skills/pptx"
            ]
        }
    },
    {
        "name": "productivity",
        "title": "Productivity",
        "description": "Learn, write and set things up",
        "category": "Skills",
        "author": "December",
        "version": "1.0.0",
        "docs": "https://trydecember.com/docs/skills/",
        "mcpServers": {},
        "skills": [
            {
                "name": "internal-comms",
                "description": "A set of resources to help me write all kinds of internal communications, using the formats that my company likes to use. Claude should use this skill whenever asked to write some sort of internal communications (status reports, leadership updates, 3P updates, company newsletters, FAQs, incident reports, project updates, etc.).",
                "from": "anthropics/skills"
            },
            {
                "name": "teach",
                "description": "Teach the user a new skill or concept, within this workspace.",
                "userOnly": true,
                "from": "mattpocock/skills"
            },
            {
                "name": "to-questionnaire",
                "description": "Turn a decision you can't fully answer into a questionnaire for someone else to fill in.",
                "userOnly": true,
                "from": "mattpocock/skills"
            },
            {
                "name": "wait-what",
                "description": "Stop. That last message did not land: re-pitch it.",
                "userOnly": true,
                "from": "mattpocock/skills"
            },
            {
                "name": "wizard",
                "description": "Generate an interactive bash wizard that walks a human through steps only they can perform. Use when provisioning infrastructure, setting up credentials or CI secrets, walking an unfamiliar third-party dashboard, or running a one-off migration or cutover. Don't invoke this for steps the agent can perform itself.",
                "from": "mattpocock/skills"
            }
        ]
    },
    {
        "name": "pull-requests",
        "title": "Pull requests",
        "description": "Reviews, red checks and conflicts",
        "category": "Skills",
        "author": "December",
        "version": "1.0.0",
        "docs": "https://trydecember.com/docs/skills/",
        "mcpServers": {},
        "skills": [
            {
                "name": "address-review",
                "description": "Works through the review comments on a pull request: fixes what is right, answers what is not. Use when the user asks to handle review comments, feedback or requested changes on a pull request."
            },
            {
                "name": "fix-ci",
                "description": "Finds out why CI is red and fixes the cause. Use when a check, a build, a workflow or a pipeline fails on a branch or a pull request."
            },
            {
                "name": "resolve-conflicts",
                "description": "Resolves merge, rebase and cherry-pick conflicts and keeps what both sides wanted. Use when Git reports conflicts, or when a branch must be brought up to date with its base."
            }
        ]
    },
    {
        "name": "sentry",
        "title": "Sentry",
        "description": "Issues, stack traces and fixes",
        "category": "Monitoring",
        "author": "December",
        "version": "1.1.0",
        "docs": "https://docs.sentry.io/product/sentry-mcp/",
        "keyUrl": "https://sentry.io/settings/account/api/auth-tokens/",
        "secrets": [
            {
                "name": "SENTRY_AUTH_TOKEN",
                "label": "Sentry auth token",
                "optional": true
            },
            {
                "name": "SENTRY_ORG",
                "label": "Sentry organization slug",
                "setting": true,
                "optional": true
            },
            {
                "name": "SENTRY_URL",
                "label": "Sentry address, e.g. https://de.sentry.io",
                "setting": true,
                "optional": true
            }
        ],
        "mcpServers": {
            "sentry": {
                "url": "https://mcp.sentry.dev/mcp",
                "transport": "http",
                "auth": "oauth"
            }
        },
        "skills": [
            {
                "name": "fix-sentry-issue",
                "description": "Takes an error from Sentry to its cause in the code and a tested fix. Use when the user mentions a Sentry issue or link, or asks which errors in production matter most."
            }
        ]
    },
    {
        "name": "vercel",
        "title": "Vercel",
        "description": "Builds, logs and deployments",
        "category": "Cloud & deploys",
        "author": "December",
        "version": "1.0.0",
        "docs": "https://vercel.com/docs/cli",
        "keyUrl": "https://vercel.com/account/settings/tokens",
        "secrets": [
            {
                "name": "VERCEL_TOKEN",
                "label": "Vercel token"
            }
        ],
        "mcpServers": {},
        "skills": [
            {
                "name": "ai-sdk",
                "description": "Vercel AI SDK expert guidance. Use when building AI-powered features — chat interfaces, text generation, structured output, tool calling, agents, MCP integration, streaming, embeddings, reranking, image generation, or working with any LLM provider.",
                "from": "vercel/vercel-plugin"
            },
            {
                "name": "cdn-caching",
                "description": "Debug Vercel CDN caching — cache hit rate, stale content, revalidation behavior, ISR + PPR, per-request cache reasons (cacheReason) and PPR state (ppr_state), and costs.",
                "from": "vercel/vercel-plugin"
            },
            {
                "name": "env-vars",
                "description": "Vercel environment variable expert guidance. Use when working with .env files, vercel env commands, Secret or Config variable types, OIDC tokens, or managing environment-specific configuration.",
                "from": "vercel/vercel-plugin"
            },
            {
                "name": "vercel-deployments",
                "description": "Finds out why a Vercel deployment fails or behaves wrong, and gets a preview or a rollback done safely. Use when a Vercel build fails, a deployed page gives errors, environment variables are missing, or the user wants to deploy, promote or roll back."
            },
            {
                "name": "vercel-functions",
                "description": "Vercel Functions expert guidance — Node.js/Bun/Python runtimes, Fluid Compute, long-duration (30 min) functions, large functions (5 GB bundles), Docker/OCI container images, plan limits, streaming, WebSockets, and legacy Cron Jobs (new scheduled work belongs to vercel-schedules). Use when configuring, debugging, or optimizing server-side code running on Vercel.",
                "from": "vercel/vercel-plugin"
            }
        ]
    },
    {
        "name": "xlsx",
        "title": "Excel",
        "description": "Make and edit spreadsheets",
        "category": "Documents",
        "author": "Anthropic",
        "version": "1.0.0",
        "docs": "https://github.com/anthropics/skills",
        "mcpServers": {},
        "skills": [
            {
                "name": "xlsx",
                "description": "Use this skill any time a spreadsheet file is the primary input or output. This means any task where the user wants to: open, read, edit, or fix an existing .xlsx, .xlsm, .xltx, .csv, or .tsv file (e.g., adding columns, computing formulas, formatting, charting, cleaning messy data); create a new spreadsheet from scratch or from other data sources; or convert between tabular file formats. Trigger especially when the user references a spreadsheet file by name or path — even casually (like \\\"the xlsx in my downloads\\\") — and wants something done to it or produced from it. Also trigger for cleaning or restructuring messy tabular data files (malformed rows, misplaced headers, junk data) into proper spreadsheets. The deliverable must be a spreadsheet file. Do NOT trigger when the primary deliverable is a Word document, HTML report, standalone Python script, database pipeline, or Google Sheets API integration, even if tabular data is involved."
            }
        ],
        "remote": {
            "repo": "anthropics/skills",
            "sha": "719bc4d770751e89b8937629f83a2f87bcdef070",
            "skills": [
                "skills/xlsx"
            ]
        }
    },
    {
        "name": "mcp-builder",
        "title": "MCP builder",
        "description": "Plan, write and test an MCP server",
        "category": "Skills",
        "author": "Anthropic",
        "version": "1.0.0",
        "docs": "https://github.com/anthropics/skills",
        "mcpServers": {},
        "skills": [
            {
                "name": "mcp-builder",
                "description": "Guide for creating high-quality MCP (Model Context Protocol) servers that enable LLMs to interact with external services through well-designed tools. Use when building MCP servers to integrate external APIs or services, whether in Python (FastMCP) or Node/TypeScript (MCP SDK)."
            }
        ],
        "remote": {
            "repo": "anthropics/skills",
            "sha": "719bc4d770751e89b8937629f83a2f87bcdef070",
            "skills": [
                "skills/mcp-builder"
            ]
        }
    },
    {
        "name": "slack-gif-creator",
        "title": "Slack GIF creator",
        "description": "Make animated GIFs for Slack",
        "category": "Work & chat",
        "author": "Anthropic",
        "version": "1.0.0",
        "docs": "https://github.com/anthropics/skills",
        "mcpServers": {},
        "skills": [
            {
                "name": "slack-gif-creator",
                "description": "Knowledge and utilities for creating animated GIFs optimized for Slack. Provides constraints, validation tools, and animation concepts. Use when users request animated GIFs for Slack like \"make me a GIF of X doing Y for Slack.\""
            }
        ],
        "remote": {
            "repo": "anthropics/skills",
            "sha": "719bc4d770751e89b8937629f83a2f87bcdef070",
            "skills": [
                "skills/slack-gif-creator"
            ]
        }
    },
    {
        "name": "airtable",
        "title": "Airtable",
        "description": "Bases, tables and records",
        "category": "Databases",
        "author": "Airtable",
        "version": "1.0.0",
        "docs": "https://support.airtable.com/docs/using-the-airtable-mcp-server",
        "mcpServers": {
            "airtable": {
                "url": "https://mcp.airtable.com/mcp",
                "transport": "http",
                "auth": "oauth"
            }
        }
    },
    {
        "name": "calendly",
        "title": "Calendly",
        "description": "Event types, bookings and free times",
        "category": "Work & chat",
        "author": "Calendly",
        "version": "1.0.0",
        "docs": "https://developer.calendly.com/calendly-mcp-server",
        "mcpServers": {
            "calendly": {
                "url": "https://mcp.calendly.com",
                "transport": "http",
                "auth": "oauth"
            }
        }
    },
    {
        "name": "clerk",
        "title": "Clerk",
        "description": "Apps, users and organizations",
        "category": "Cloud & deploys",
        "author": "Clerk",
        "version": "1.0.0",
        "docs": "https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server",
        "mcpServers": {
            "clerk": {
                "url": "https://mcp.clerk.com/mcp",
                "transport": "http",
                "auth": "oauth"
            }
        }
    },
    {
        "name": "confluence",
        "title": "Confluence",
        "description": "Pages, spaces and search",
        "category": "Work & chat",
        "author": "Atlassian",
        "version": "1.0.0",
        "docs": "https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/",
        "mcpServers": {
            "atlassian": {
                "url": "https://mcp.atlassian.com/v2/mcp",
                "transport": "http",
                "auth": "oauth"
            }
        }
    },
    {
        "name": "gitlab",
        "title": "GitLab",
        "description": "Issues, merge requests and pipelines",
        "category": "Code & CI",
        "author": "GitLab",
        "version": "1.0.0",
        "docs": "https://docs.gitlab.com/user/gitlab_duo/model_context_protocol/mcp_server/",
        "mcpServers": {
            "gitlab": {
                "url": "https://gitlab.com/api/v4/mcp",
                "transport": "http",
                "auth": "oauth"
            }
        }
    },
    {
        "name": "jira",
        "title": "Jira",
        "description": "Issues, projects and sprints",
        "category": "Work & chat",
        "author": "Atlassian",
        "version": "1.0.0",
        "docs": "https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/",
        "mcpServers": {
            "atlassian": {
                "url": "https://mcp.atlassian.com/v2/mcp",
                "transport": "http",
                "auth": "oauth"
            }
        }
    },
    {
        "name": "miro",
        "title": "Miro",
        "description": "Boards, diagrams and notes",
        "category": "Work & chat",
        "author": "Miro",
        "version": "1.0.0",
        "docs": "https://developers.miro.com/docs/miro-mcp",
        "mcpServers": {
            "miro": {
                "url": "https://mcp.miro.com/",
                "transport": "http",
                "auth": "oauth"
            }
        }
    },
    {
        "name": "mixpanel",
        "title": "Mixpanel",
        "description": "Events, funnels and reports",
        "category": "Monitoring",
        "author": "Mixpanel",
        "version": "1.0.0",
        "docs": "https://docs.mixpanel.com/docs/features/mcp",
        "mcpServers": {
            "mixpanel": {
                "url": "https://mcp.mixpanel.com/mcp",
                "transport": "http",
                "auth": "oauth"
            }
        }
    },
    {
        "name": "notion",
        "title": "Notion",
        "description": "Pages, databases and search",
        "category": "Work & chat",
        "author": "Notion",
        "version": "1.0.0",
        "docs": "https://developers.notion.com/docs/get-started-with-mcp",
        "mcpServers": {
            "notion": {
                "url": "https://mcp.notion.com/mcp",
                "transport": "http",
                "auth": "oauth"
            }
        }
    },
    {
        "name": "prisma",
        "title": "Prisma",
        "description": "Postgres databases and backups",
        "category": "Databases",
        "author": "Prisma",
        "version": "1.0.0",
        "docs": "https://www.prisma.io/docs/ai/tools/mcp-server",
        "mcpServers": {
            "prisma": {
                "url": "https://mcp.prisma.io/mcp",
                "transport": "http",
                "auth": "oauth"
            }
        }
    },
    {
        "name": "todoist",
        "title": "Todoist",
        "description": "Tasks, projects and due dates",
        "category": "Work & chat",
        "author": "Doist",
        "version": "1.0.0",
        "docs": "https://developer.todoist.com/api/v1/",
        "mcpServers": {
            "todoist": {
                "url": "https://ai.todoist.net/mcp",
                "transport": "http",
                "auth": "oauth"
            }
        }
    }
]
