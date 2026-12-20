// Landing page FAQ. The visible FAQ and the FAQPage structured data both read this list,
// so Google always sees exactly the questions that are on the page.
// In answers, `backticks` mark inline code.

export interface FaqEntry {
    label: string
    question: string
    answer: string[]
}

export const landingFaq: FaqEntry[] = [
    {
        label: 'Comparison',
        question: 'How is December different from Claude Code or Codex?',
        answer: [
            "Those tools are built around one company's models. December works with any model, with your own keys or a plan you already pay for.",
            'It is fully open source, and in December Cloud it works on its own computer, not just in your terminal.',
        ],
    },
    {
        label: 'Computer',
        question: "What is December's computer?",
        answer: [
            'In December Cloud, each session runs on its own cloud computer: Ubuntu 24.04 with a desktop and Chrome. December runs your app there and clicks through it with the mouse and the keyboard.',
            'You watch it live in the Computer tab. The tab is watch only, so you tell December what to do in the chat.',
        ],
    },
    {
        label: 'Pricing',
        question: 'Is December free?',
        answer: [
            'Yes. The CLI is free and open source. With your own API keys, you only pay your model provider, with no markup.',
            'December Cloud is optional. It uses December credits or your own API keys.',
        ],
    },
    {
        label: 'Install',
        question: 'How do I install December?',
        answer: [
            'On macOS or Linux, run `curl -fsSL https://trydecember.com/install.sh | bash`. On Windows, run `irm https://trydecember.com/install.ps1 | iex` in PowerShell. With Node.js 18 or later you can also use `npm install -g @trydecember/cli`. Then run `december` in your project folder and type `/login` to connect a model.',
            'To skip the install, use December Cloud in your browser at app.trydecember.com.',
        ],
    },
    {
        label: 'Privacy',
        question: 'Does my code leave my machine?',
        answer: [
            'Only to the model provider you pick. December runs on your machine, and with your own keys, requests go straight from your machine to your provider.',
            "Nothing goes through December's servers unless you sign in with December Cloud.",
        ],
    },
    {
        // the privacy page says the same: "We Do Not Train On Your Code"
        label: 'Training',
        question: 'Does December train on my code?',
        answer: [
            'No. December does not use your code, your prompts, or your repositories to train models.',
            'With your own keys or your own plan, the terms of your model provider apply to the requests.',
        ],
    },
]

const escapeHtml = (text: string) =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const CODE_CLASS =
    'font-mono text-[13px] text-[#090a0f] bg-[#f8fafc] border border-[#e2e8f0] px-1 py-0.5'

/** One answer paragraph as HTML, with `code` spans styled like the rest of the page. */
export const faqParagraphHtml = (paragraph: string): string =>
    escapeHtml(paragraph).replace(/`([^`]+)`/g, `<code class="${CODE_CLASS}">$1</code>`)

/** FAQPage JSON-LD for the landing page. */
export const landingFaqJsonLd = {
    '@type': 'FAQPage',
    '@id': 'https://trydecember.com/#faq',
    mainEntity: landingFaq.map((entry) => ({
        '@type': 'Question',
        name: entry.question,
        acceptedAnswer: {
            '@type': 'Answer',
            text: entry.answer.join(' ').replace(/`/g, ''),
        },
    })),
}
