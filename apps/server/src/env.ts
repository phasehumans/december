import path from 'path'

// only this file of shared: the package index reads the env when it loads, before .env is read
import { DEFAULT_MAX_RUNNING_COMPUTERS } from '@december/shared/machine'
import dotenv from 'dotenv'
import { z } from 'zod'

const envFile = process.env.NODE_ENV === 'test' ? '.env.test' : '.env'

if (!process.env.ENV_LOADED) {
    dotenv.config({
        path: path.resolve(process.cwd(), `../../${envFile}`),
    })
    process.env.ENV_LOADED = 'true'
}

const emptyAsUndefined = z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.string().min(1).optional()
)

const emptyToUndefined = (val: unknown) =>
    typeof val === 'string' && val.trim() === '' ? undefined : val

// a whole number at or above min; empty means the default
const intOrDefault = (fallback: number, min = 0) =>
    z.preprocess(emptyToUndefined, z.coerce.number().int().min(min).default(fallback))

// a whole number above zero, or undefined when empty
const optionalInt = z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).optional())

const envSchema = z
    .object({
        PORT: z.coerce.number().default(4000),
        NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
        WEB_URL: z.string().url().default('http://localhost:2000'),
        APP_URL: z.string().url().default('http://localhost:3000'),
        SERVER_URL: z.string().url().default('http://localhost:4000'),
        RESEND_API_KEY: emptyAsUndefined,
        // browser push (#636): a P-256 key pair in base64url (65-byte public, 32-byte private).
        // without them, push is off and the account page hides its switch
        VAPID_PUBLIC_KEY: emptyAsUndefined,
        VAPID_PRIVATE_KEY: emptyAsUndefined,
        VAPID_SUBJECT: emptyAsUndefined,
        SENDER_EMAIL: z.preprocess(
            (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
            z.string().email().optional()
        ),

        DATABASE_URL: z.string().min(1),
        S3_ENDPOINT: z.string().url(),
        S3_REGION: z.string().default('us-east-1'),
        S3_ACCESS_KEY: z.string().min(1),
        S3_SECRET_KEY: z.string().min(1),
        S3_BUCKET: z.string().default('december-storage'),
        S3_FORCE_PATH_STYLE: z
            .preprocess((val) => val === 'true' || val === true || val === undefined, z.boolean())
            .default(true),

        ACCESS_TOKEN_SECRET: z.string().min(1),
        ACCESS_TOKEN_EXPIRES_IN: z.string().default('30d'),

        GOOGLE_CLIENT_ID: emptyAsUndefined,
        GOOGLE_CLIENT_SECRET: emptyAsUndefined,
        GITHUB_CLIENT_ID: emptyAsUndefined,
        GITHUB_CLIENT_SECRET: emptyAsUndefined,
        // the gitlab.com oauth app (#627, #645). gitlab stays "coming soon" until both are set
        GITLAB_CLIENT_ID: emptyAsUndefined,
        GITLAB_CLIENT_SECRET: emptyAsUndefined,
        // default: <SERVER_URL>/api/v1/integrations/gitlab/callback
        GITLAB_REDIRECT_URI: z.preprocess(
            (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
            z.string().url().optional()
        ),

        RAZORPAY_KEY_ID: emptyAsUndefined,
        RAZORPAY_KEY_SECRET: emptyAsUndefined,
        RAZORPAY_WEBHOOK_SECRET: emptyAsUndefined,
        USD_TO_INR_RATE: z.coerce.number().default(92.68),
        // referrals (#638): the credit for the inviter and for the new account, paid when the
        // new account first pays for credits, and how many paid referrals one inviter can have
        REFERRAL_CREDIT_CENTS: z.coerce.number().int().min(0).default(500),
        REFERRAL_MAX_PER_INVITER: z.coerce.number().int().min(0).default(20),
        // the smallest paid top-up of the new account that pays the referral credits. a
        // smaller top-up leaves the referral pending, so a $1 payment cannot farm the credit
        REFERRAL_MIN_TOPUP_CENTS: z.coerce.number().int().min(0).default(1000),

        // team accounts are off: the product is for one person. the tables and the code stay.
        // 'true' turns the /team routes on again (see issue 640)
        TEAMS_ENABLED: z.preprocess((val) => val === 'true' || val === true, z.boolean()),

        // a new session asks GitHub if December can see its repo and branch. empty: on,
        // except in tests (they never call GitHub; a test turns it on and fakes GitHub)
        GITHUB_REPO_CHECK: z.preprocess(
            (val) => (val === undefined || val === '' ? undefined : val === 'true' || val === true),
            z.boolean().optional()
        ),

        // December credits run Claude only, on this key. own keys never fall back to it
        ANTHROPIC_API_KEY: emptyAsUndefined,
        BCRYPT_SALT_ROUNDS: z.coerce.number().default(10),
        SECRETS_ENC_KEY: z
            .string()
            .min(64)
            .default('0000000000000000000000000000000000000000000000000000000000000000'),
        REDIS_URL: emptyAsUndefined,
        AGENT_TOKEN_SECRET: emptyAsUndefined,
        // running computers per user, the same key in the worker (sandbox-limits.ts)
        MAX_CONCURRENT_SESSIONS_PER_USER: z.coerce.number().default(DEFAULT_MAX_RUNNING_COMPUTERS),
        // the credits a new session on December credits needs before it starts, in cents
        MIN_SESSION_START_BALANCE_IN_CENTS: z.coerce.number().int().min(0).default(50),
        // the price of a model with no known rate, in USD per 1M tokens
        FALLBACK_MODEL_INPUT_RATE: z.coerce.number().min(0).default(2),
        FALLBACK_MODEL_OUTPUT_RATE: z.coerce.number().min(0).default(8),
        // the preview runtime sends it in x-december-runtime-secret. without it, the
        // runtime callback refuses every call
        RUNTIME_SHARED_SECRET: emptyAsUndefined,
        // comma-separated; only these verified accounts can use the admin panel (#624)
        ADMIN_EMAILS: emptyAsUndefined,
        // the web path of the admin panel. only admins are told it (profile.adminPath)
        // empty means not set, so a blank ADMIN_PATH= line parses
        ADMIN_PATH: z.preprocess(
            (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
            z
                .string()
                .regex(/^\/[a-z0-9-]{6,64}$/, 'ADMIN_PATH must look like /ops-x7k2q')
                .optional()
        ),
        // the most credits an admin gives in 24 hours, in cents: approved requests and
        // credits added by hand together ($50)
        ADMIN_DAILY_CREDIT_CAP_CENTS: z.coerce.number().int().min(0).default(5000),
        // the deployed commit, set at docker build time (admin system tab)
        GIT_SHA: emptyAsUndefined,
        // Cloudflare, read only, for the admin panel: deploys, traffic and page speed of the
        // web app and the landing page. The token needs Account Analytics Read, Analytics Read
        // (zone) and Cloudflare Pages Read, nothing more. PAGES_PROJECTS is comma-separated
        CLOUDFLARE_API_TOKEN: emptyAsUndefined,
        CLOUDFLARE_ACCOUNT_ID: emptyAsUndefined,
        CLOUDFLARE_ZONE_ID: emptyAsUndefined,
        CLOUDFLARE_PAGES_PROJECTS: emptyAsUndefined,
        GITHUB_APP_ID: emptyAsUndefined,
        GITHUB_APP_NAME: emptyAsUndefined,
        GITHUB_APP_PRIVATE_KEY: emptyAsUndefined,
        GITHUB_APP_WEBHOOK_SECRET: emptyAsUndefined,

        // product limits. each default is the value the code had before it moved here
        // the one-time free credits a user can request (#624 part 2), in cents
        FREE_CREDITS_IN_CENTS: intOrDefault(500),
        // the free plan run of a person at $0 (review SgKC2kAqZKfZZg95nYvCFi). off unless
        // 'true' (K9); the cap is the most December pays for one person, in cents (G4)
        FREE_PLAN_ENABLED: z.preprocess((val) => val === 'true' || val === true, z.boolean()),
        FREE_PLAN_CAP_IN_CENTS: intOrDefault(100, 1),
        // all free plans of one UTC day together (G9) and free plans from one IP a day (G10)
        FREE_PLAN_DAILY_BUDGET_IN_CENTS: intOrDefault(2000),
        FREE_PLAN_PER_IP_PER_DAY: intOrDefault(3, 1),
        // how long a sign-in or sign-up code works
        LOGIN_CODE_TTL_MINUTES: intOrDefault(10, 1),
        // a deleted account is purged for good this long after the delete
        ACCOUNT_PURGE_AFTER_DAYS: intOrDefault(90, 1),
        // files sent with a prompt (#634). the web build reads the same keys
        ATTACHMENT_MAX_FILES: intOrDefault(5, 1),
        ATTACHMENT_MAX_MB: intOrDefault(5, 1),
        ATTACHMENT_SESSION_MAX_MB: intOrDefault(50, 1),
        // requests per 15 minutes (global, auth, refresh) or per minute (runtime, cli).
        // empty: 5000, 100 and 500 in development, 1000, 30 and 150 elsewhere; 30 and 60
        RATE_LIMIT_GLOBAL: optionalInt,
        RATE_LIMIT_AUTH: optionalInt,
        RATE_LIMIT_REFRESH: optionalInt,
        RATE_LIMIT_RUNTIME: intOrDefault(30, 1),
        RATE_LIMIT_CLI: intOrDefault(60, 1),
        // the limits of single routes. the window of each is in the code: per minute, per 15
        // minutes (15m), per 5 minutes (5m) or per hour (1h). .env.test sets 1000 for the
        // routes that tests call many times
        RATE_LIMIT_DEVICE_CODE: intOrDefault(5, 1), // 5m, cli sign-in codes
        RATE_LIMIT_DEVICE_POLL: intOrDefault(180, 1), // 15m, cli sign-in polling
        RATE_LIMIT_MODEL_COMMAND: intOrDefault(20, 1), // per minute, /model in a session
        RATE_LIMIT_KEY_CHECK: intOrDefault(10, 1), // 15m, checking an own api key
        RATE_LIMIT_MACHINE_COMMAND: intOrDefault(60, 1), // per minute, files and processes of a computer
        RATE_LIMIT_MACHINE_POLL: intOrDefault(240, 1), // per minute, the process list an open Computer tab reads again and again (12 a tab)
        RATE_LIMIT_RAZORPAY_WEBHOOK: intOrDefault(120, 1), // per minute
        RATE_LIMIT_BILLING_ORDER: intOrDefault(15, 1), // per minute, new top-up orders
        RATE_LIMIT_BILLING_VERIFY: intOrDefault(30, 1), // per minute, payment checks
        RATE_LIMIT_CREDIT_REQUEST: intOrDefault(5, 1), // 1h, free credit requests
        RATE_LIMIT_SMART_SEARCH: intOrDefault(30, 1), // per minute
        RATE_LIMIT_SESSION_STOP: intOrDefault(30, 1), // per minute
        RATE_LIMIT_PULL_REQUEST: intOrDefault(10, 1), // per minute, opening a pull request
        RATE_LIMIT_PULL_REQUEST_REVIEW: intOrDefault(30, 1), // per minute, writes from the pull request tab
        RATE_LIMIT_PLUGIN_FETCH: intOrDefault(30, 1), // 15m, fetching a plugin
        RATE_LIMIT_SECRET_VALUE: intOrDefault(60, 1), // 15m, reading a secret value
        RATE_LIMIT_TEAM_INVITE: intOrDefault(30, 1), // 1h, team invites
        RATE_LIMIT_FEEDBACK: intOrDefault(10, 1), // 1h, feedback messages
        RATE_LIMIT_PASSWORD_CHANGE: intOrDefault(10, 1), // 15m, settings password change
        RATE_LIMIT_ADMIN_WRITE: intOrDefault(60, 1), // 15m, admin panel changes

        // internal timeouts, in ms. each default is the value the code had before
        GITHUB_API_TIMEOUT_MS: intOrDefault(5000, 1), // github sign-in and app install calls
        GITHUB_INSTALLATION_TIMEOUT_MS: intOrDefault(3000, 1), // reading an app installation
        CLOUDFLARE_API_TIMEOUT_MS: intOrDefault(8000, 1), // admin panel cloudflare stats
        HEALTH_CHECK_TIMEOUT_MS: intOrDefault(2000, 1), // admin system checks (status page: 3x)
        ADMIN_STATS_QUERY_TIMEOUT_MS: intOrDefault(20000, 1), // one admin stats transaction
        ADMIN_STATS_STATEMENT_TIMEOUT_MS: intOrDefault(5000, 1), // one admin stats sql statement
        PLUGIN_ARCHIVE_TIMEOUT_MS: intOrDefault(30000, 1), // downloading a plugin from github
        SANDBOX_COMMAND_TIMEOUT_MS: intOrDefault(120000, 1), // a command in a sandbox (worker too)
        SESSION_COMMAND_TIMEOUT_MS: intOrDefault(30000, 1), // a slash command in a sandbox
        WORKSPACE_FILE_READ_TIMEOUT_MS: intOrDefault(20000, 1), // the file viewer reading a file
        PR_REFRESH_WAIT_MS: intOrDefault(2000, 1), // the pull request list answers after this
        PR_REFRESH_LOCK_MS: intOrDefault(30000, 1), // a hung pull request refresh is let go after this
        // the timeouts below are read by the worker
        GITHUB_RUN_TEST_TIMEOUT_MS: intOrDefault(900000, 1), // the tests of a github app run
        MCP_CONNECT_TIMEOUT_MS: intOrDefault(20000, 1), // connecting a user's mcp server
        PLUGIN_MCP_CONNECT_TIMEOUT_MS: intOrDefault(30000, 1), // connecting a plugin's mcp servers
        HEARTBEAT_PING_TIMEOUT_MS: intOrDefault(10000, 1), // the better stack heartbeat ping
        CHECKPOINT_TIMEOUT_MS: intOrDefault(60000, 1), // a workspace snapshot before a turn
        EPHEMERAL_SANDBOX_TIMEOUT_MS: intOrDefault(600000, 1), // a one-off task sandbox
        // the sandbox keys below are read by the worker; the server shows the idle default
        // the idle pause of a user who did not choose one: 10, 30 or 60
        SANDBOX_IDLE_STOP_MINUTES: z.preprocess(
            emptyToUndefined,
            z.coerce
                .number()
                .refine((n) => [10, 30, 60].includes(n), 'must be 10, 30 or 60')
                .default(10)
        ),
        // the worker reads these two: starts at once on one worker, and kept images per repository
        WORKER_CONCURRENCY: z.coerce.number().int().positive().default(20),
        REPO_SNAPSHOTS: z.preprocess(emptyToUndefined, z.enum(['on', 'off']).default('on')),
        // 'on': a computer is made ready while a prompt with a repository is typed
        WARM_COMPUTERS: z.preprocess(emptyToUndefined, z.enum(['on', 'off']).default('on')),
        // the worker reads it. 'on': a chat on credits stays in the prompt cache for 1 hour
        LONG_PROMPT_CACHE: z.preprocess(emptyToUndefined, z.enum(['on', 'off']).default('on')),
        // E2B pauses a sandbox this long after its timeout was last set
        E2B_SANDBOX_TIMEOUT_MINUTES: intOrDefault(30, 1),
        // the E2B template a new sandbox starts from
        E2B_TEMPLATE: z.preprocess(emptyToUndefined, z.string().default('base')),

        // the keys below are read by the worker, the agent package, the database package,
        // docker-compose.yml or scripts/, not by the server. they are here so this schema
        // lists every key of the env files
        // cloud sandboxes (worker, and the server's sandbox commands)
        E2B_API_KEY: emptyAsUndefined,
        // running computers of all users together, a little under the cap of the E2B plan.
        // empty: no count, and only a refusal from E2B says the account is full (worker)
        E2B_MAX_RUNNING: optionalInt,
        // the test database (packages/database, when NODE_ENV is test). empty in production
        TEST_DATABASE_URL: emptyAsUndefined,
        // production redis password (docker-compose.yml). local redis has none
        REDIS_PASSWORD: emptyAsUndefined,
        // worker heartbeat ping to Better Stack, optional
        BETTERSTACK_WORKER_HEARTBEAT_URL: z.preprocess(
            (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
            z.string().url().optional()
        ),
        // agent traces (packages/agent/src/telemetry). 'true' traces local runs outside
        // development too; keep it false in production
        DECEMBER_DEV_TELEMETRY: z.preprocess((val) => val === 'true' || val === true, z.boolean()),
        LANGFUSE_PUBLIC_KEY: emptyAsUndefined,
        LANGFUSE_SECRET_KEY: emptyAsUndefined,
        LANGFUSE_BASE_URL: z.preprocess(
            (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
            z.string().url().default('https://cloud.langfuse.com')
        ),
        // gmail smtp for personal notes (scripts/email-sender.ts)
        SMTP_USER: emptyAsUndefined,
        SMTP_PASS: emptyAsUndefined,
    })
    .superRefine((data, ctx) => {
        if (data.NODE_ENV === 'production') {
            if (
                data.SECRETS_ENC_KEY ===
                '0000000000000000000000000000000000000000000000000000000000000000'
            ) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message:
                        'SECRETS_ENC_KEY must be configured with a unique 64-character secret key in production.',
                    path: ['SECRETS_ENC_KEY'],
                })
            }

            if (!data.REDIS_URL) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: 'REDIS_URL must be configured in production.',
                    path: ['REDIS_URL'],
                })
            }

            if (!data.AGENT_TOKEN_SECRET) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: 'AGENT_TOKEN_SECRET must be configured in production.',
                    path: ['AGENT_TOKEN_SECRET'],
                })
            }
        }
    })

const parsedEnv = envSchema.safeParse(process.env)

if (!parsedEnv.success) {
    console.error('Environment validation failed:')
    console.error(JSON.stringify(parsedEnv.error.format(), null, 2))
    process.exit(1)
}

export const env = parsedEnv.data
export type Env = z.infer<typeof envSchema>
