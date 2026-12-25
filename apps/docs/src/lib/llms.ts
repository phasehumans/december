// Builds llms.txt (https://llmstxt.org/) from the docs and blog sources at build time.
// Every fact in KEY_FACTS must also be on a docs page or on the landing page: update both together.
import { loadBlogPosts } from './blog-posts'
import { byokProviders } from './byok-providers'
import { docMarkdown } from './docs-markdown'
import { docCategories } from './docs-nav'

const SITE = 'https://trydecember.com'

interface PageFrontmatter {
    title: string
    description?: string
}

interface LinkedPage {
    slug: string
    title: string
    description: string
    url: string
}

const docModules = import.meta.glob<{ frontmatter: PageFrontmatter }>('../pages/docs/*.mdx', {
    eager: true,
})

const SUMMARY =
    'December is a coding agent. It reads your code, writes changes, and runs commands such as your tests. You can use it in your terminal with the CLI, or in December Cloud, where it works on its own cloud computer and you watch it live.'

const KEY_FACTS = [
    'Install the CLI with `curl -fsSL https://trydecember.com/install.sh | bash` (macOS, Linux, WSL), `irm https://trydecember.com/install.ps1 | iex` (Windows PowerShell), or `npm install -g @trydecember/cli` (Node.js 18 or later). Then run `december` in your project folder.',
    'Run one prompt without the interactive session: `december --print "fix the failing tests"`.',
    'Connect a model with `/login`. You can link a plan you already pay for (Claude, ChatGPT, GitHub Copilot, Gemini or Amazon Q Developer), sign in with December and use December credits, or use your own API keys.',
    `Your own keys work with ${byokProviders.length} providers, for example Anthropic, OpenAI, Google Gemini, DeepSeek, Groq, Mistral and OpenRouter. Runs on your own keys use no December credits.`,
    'Price: the CLI is free. With your own API keys, you pay only your model provider, with no markup. December Cloud is optional: it uses December credits or your own API keys, and there is no subscription. December adds a 5% fee to each credit payment, so $10 of credits costs $10.50.',
    'Claude Code and Codex are built around the models of one company. December works with any model, and it runs in your terminal and on its own cloud computer.',
    'December Cloud is at https://app.trydecember.com. Each session runs on its own cloud computer: Ubuntu 24.04 with a desktop and Chrome. December tests your app in Chrome, and you watch it live in the Computer tab (watch only). Connect a GitHub repository, or describe the app you want to build.',
    'In a project folder, December saves your files at each turn. Run `/rewind` to undo a change.',
    'December reads the project rules in `AGENTS.md` in every session. Skills, hooks, plugins and MCP servers add more workflows and tools.',
    'The GitHub App starts December from a comment on a GitHub issue or pull request.',
]

const toLink = (page: LinkedPage) =>
    `- [${page.title}](${page.url})${page.description ? `: ${page.description}` : ''}`

function slugFromPath(filePath: string): string {
    return filePath
        .split('/')
        .pop()!
        .replace(/\.mdx$/, '')
}

/** The docs pages by slug: the intro page has the slug "index" */
function loadDocs(): Map<string, LinkedPage> {
    const bySlug = new Map<string, LinkedPage>()
    for (const [filePath, mod] of Object.entries(docModules)) {
        const slug = slugFromPath(filePath)
        bySlug.set(slug, {
            slug,
            title: mod.frontmatter.title,
            description: mod.frontmatter.description ?? '',
            url: `${SITE}/docs/${slug}.md`,
        })
    }
    return bySlug
}

/** The text of every docs page in one file, in sidebar order. The intro page goes first. */
export function buildLlmsFullTxt(): string {
    const inSidebar = docCategories.flatMap((category) => category.items.map((item) => item.slug))
    const slugs = new Set(['index', ...inSidebar, ...loadDocs().keys()])
    const pages = [...slugs].map((slug) => {
        const url = slug === 'index' ? `${SITE}/docs/` : `${SITE}/docs/${slug}/`
        return docMarkdown(slug).replace('\n', `\n\nPage: ${url}\n`)
    })
    return [`# December docs\n\n> ${SUMMARY}\n`, ...pages].join('\n---\n\n')
}

/** One section for each sidebar category, in sidebar order. The intro page goes first. */
function docSections(): string[] {
    const docs = loadDocs()
    const lines: string[] = []
    docCategories.forEach((category, index) => {
        const pages = category.items.flatMap((item) => docs.get(item.slug) ?? [])
        const intro = index === 0 ? docs.get('index') : undefined
        if (intro) pages.unshift(intro)
        for (const page of pages) docs.delete(page.slug)
        if (pages.length > 0) lines.push(`## ${category.category}`, '', ...pages.map(toLink), '')
    })
    // a page missing from the sidebar still gets listed
    docs.delete('index')
    if (docs.size > 0) lines.push('## More docs', '', ...[...docs.values()].map(toLink), '')
    return lines
}

export async function buildLlmsTxt(): Promise<string> {
    const posts = await loadBlogPosts()
    const lines = [
        '# December',
        '',
        `> ${SUMMARY}`,
        '',
        '## Key facts',
        '',
        ...KEY_FACTS.map((fact) => `- ${fact}`),
        '',
        ...docSections(),
        '## Optional',
        '',
        `- [All docs in one file](${SITE}/llms-full.txt): The full text of every docs page.`,
        `- [Changelog](${SITE}/docs/changelog/): What changed in each release.`,
        `- [Source code](https://github.com/phasehumans/december): The December repository on GitHub.`,
        `- [Report a bug](https://github.com/phasehumans/december/issues): Open an issue, or email team@trydecember.com.`,
        ...posts.map((post) =>
            toLink({
                slug: post.slug,
                title: `Blog: ${post.title}`,
                description: post.desc,
                url: `${SITE}/blog/${post.slug}/`,
            })
        ),
        '',
    ]
    return lines.join('\n')
}
