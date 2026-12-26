// Docs page list (left on desktop, "Pages" row on phones) and the "All pages" grid order. Also used to order llms.txt.
export interface DocsNavItem {
    slug: string
    label: string
    desc: string
}

export interface DocsNavCategory {
    category: string
    items: DocsNavItem[]
}

export const docCategories: DocsNavCategory[] = [
    {
        category: 'Getting started',
        items: [
            {
                slug: 'quickstart',
                label: 'Quickstart',
                desc: 'Install the CLI or start a session in December Cloud.',
            },
        ],
    },
    {
        category: 'Core concepts',
        items: [
            {
                slug: 'architecture',
                label: 'System architecture',
                desc: 'Terminal-first coding with isolated cloud sandboxes.',
            },
            {
                slug: 'agent-loop',
                label: 'Agent loop',
                desc: 'How December reads files, plans changes, and tests its work.',
            },
            {
                slug: 'checkpoints',
                label: 'Git checkpoints',
                desc: 'Automatic restore points so you can undo any mistake with one command.',
            },
            {
                slug: 'worktrees',
                label: 'Git worktrees',
                desc: 'Isolate complex refactors and risky experiments in parallel git trees.',
            },
            {
                slug: 'artifacts',
                label: 'Plans and artifacts',
                desc: 'Get a plan from December and approve it before December changes your code.',
            },
            {
                slug: 'computer',
                label: 'Agent computer',
                desc: 'Each cloud session runs on its own computer. Watch December test your app.',
            },
        ],
    },
    {
        category: 'CLI and tools',
        items: [
            {
                slug: 'cli',
                label: 'CLI reference',
                desc: 'Every command, shortcut, and flag you can run in your terminal.',
            },
            {
                slug: 'slash-commands',
                label: 'Slash commands',
                desc: 'Built-in commands like /rewind, /model, /plan, and /login.',
            },
            {
                slug: 'memory',
                label: 'Project rules and /learn',
                desc: 'AGENTS.md rules, saving lessons with /learn, and the /memory view.',
            },
            {
                slug: 'skills',
                label: 'Skills',
                desc: 'Teach December specialized workflows for your codebase.',
            },
            {
                slug: 'all-skills',
                label: 'All skills',
                desc: 'What each skill does, and the plugin that has it.',
            },
            {
                slug: 'hooks',
                label: 'Hooks',
                desc: 'Run your own shell commands before tool calls, on prompts, and at the end of a turn.',
            },
            {
                slug: 'plugins',
                label: 'Plugins',
                desc: 'Install and manage plugins, skills, and MCP servers with /plugin.',
            },
            {
                slug: 'prompting',
                label: 'Prompting guide',
                desc: 'Simple tips for giving clear instructions and getting great results.',
            },
            {
                slug: 'configuration',
                label: 'Configuration',
                desc: 'Customize defaults and use AGENTS.md to enforce team coding rules.',
            },
        ],
    },
    {
        category: 'Ecosystem and help',
        items: [
            {
                slug: 'mcp',
                label: 'MCP servers',
                desc: 'Connect external tools, databases, and custom services via MCP.',
            },
            {
                slug: 'github-app',
                label: 'GitHub App',
                desc: 'Start December from a comment on a GitHub issue or pull request.',
            },
            {
                slug: 'integrations',
                label: 'Model providers and your own keys',
                desc: 'Bring your own API keys with zero markup on token pricing.',
            },
            {
                slug: 'security',
                label: 'Security',
                desc: 'How your API keys, local files, and secrets are protected.',
            },
            {
                slug: 'troubleshooting',
                label: 'Troubleshooting',
                desc: 'Quick solutions for common errors, rate limits, and setup questions.',
            },
        ],
    },
]
