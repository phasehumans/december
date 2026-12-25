// Loaded before every test file (bunfig.toml `[test] preload` in each package). A test
// never reaches a paid service: model providers, the sandbox provider, mail or payments.
// It also never sees a real provider key: bun loads the .env of the folder a test runs in,
// and the root .env holds December's real keys.
//
// RUN_LIVE_TESTS=1 turns the guard off, for the opt-in live provider tests only.

/** hosts that cost money or send real mail: a request to one fails the test */
const PAID_HOSTS = [
    'anthropic.com',
    'claude.ai',
    'openai.com',
    'generativelanguage.googleapis.com',
    'aiplatform.googleapis.com',
    'aiplatform.us.rep.googleapis.com',
    'aiplatform.eu.rep.googleapis.com',
    'openrouter.ai',
    'deepseek.com',
    'groq.com',
    'mistral.ai',
    'x.ai',
    'together.xyz',
    'together.ai',
    'fireworks.ai',
    'cerebras.ai',
    'perplexity.ai',
    'cohere.com',
    'cohere.ai',
    'moonshot.ai',
    'moonshot.cn',
    'bigmodel.cn',
    'z.ai',
    'e2b.dev',
    'e2b.app',
    'resend.com',
    'razorpay.com',
]

/** model provider keys: removed so no code can pick a real one up from the env */
const PROVIDER_KEY =
    /^(ANTHROPIC|CLAUDE|OPENAI|GEMINI|GOOGLE_GENAI|GOOGLE_AI|OPENROUTER|DEEPSEEK|GROQ|MISTRAL|XAI|TOGETHER|FIREWORKS|CEREBRAS|PERPLEXITY|COHERE|MOONSHOT|ZAI|GLM)_(API_KEY|AUTH_TOKEN|KEY)$/

export const isPaidHost = (hostname: string) => {
    const host = hostname.toLowerCase()
    return PAID_HOSTS.some((paid) => host === paid || host.endsWith(`.${paid}`))
}

const hostOf = (input: unknown): string | null => {
    try {
        if (typeof input === 'string') return new URL(input).hostname
        if (input instanceof URL) return input.hostname
        if (input && typeof input === 'object' && 'url' in input) {
            return new URL(String((input as { url: string }).url)).hostname
        }
    } catch {
        // Intentionally swallowed: a relative or odd url is never a paid host
    }
    return null
}

if (!process.env.RUN_LIVE_TESTS) {
    for (const name of Object.keys(process.env)) {
        if (PROVIDER_KEY.test(name)) delete process.env[name]
    }

    const realFetch = globalThis.fetch
    const guardedFetch = (async (input: unknown, init?: RequestInit) => {
        const host = hostOf(input)
        if (host && isPaidHost(host)) {
            throw new Error(
                `tests never call a paid service: blocked a request to ${host}. Mock it (msw or a mock client).`
            )
        }
        return realFetch(input as Parameters<typeof fetch>[0], init)
    }) as typeof fetch
    Object.assign(guardedFetch, realFetch)
    globalThis.fetch = guardedFetch
    // a test may swap fetch for its own mock; this keeps the guard reachable to check it
    ;(globalThis as { __paidCallGuard?: typeof fetch }).__paidCallGuard = guardedFetch
}
