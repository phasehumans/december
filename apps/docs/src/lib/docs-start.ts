import { INSTALL_COMMAND } from './install-command'

const APP_URL = import.meta.env.APP_URL || 'https://app.trydecember.com'

/** The two ways to start, on the first docs page (I-A, decided 29 Dec 2026) */
export const docsStart = {
    terminal: {
        title: 'In your terminal',
        text: 'Work in your own folder, with any model or your own keys.',
    },
    cloud: {
        title: 'In December Cloud',
        text: 'December works on its own computer. You watch it live, from any browser or your phone.',
        label: 'Open December Cloud',
        url: `${APP_URL}/signup`,
    },
}

/** The same two cards as Markdown, for /docs/index.md and /llms-full.txt */
export const docsStartMarkdown = () => {
    const { terminal, cloud } = docsStart
    return [
        `## ${terminal.title}\n\n${terminal.text}\n\n\`\`\`bash\n${INSTALL_COMMAND}\n\`\`\``,
        `## ${cloud.title}\n\n${cloud.text}\n\n[${cloud.label}](${cloud.url})`,
    ].join('\n\n')
}
