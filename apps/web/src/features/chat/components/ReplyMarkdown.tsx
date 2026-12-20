import React from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { CopyButton } from '@/features/chat/components/ChatActions'
import { tidyStreamingMarkdown } from '@/features/chat/lib/streamingMarkdown'

/**
 * The agent's reply as markdown: headings, bold, italic, inline code, links, lists, tables
 * and quotes. Fenced code is a quiet box in the look of a command's output, with Copy on
 * hover (CP4-B): no header and no colours.
 */

const REMARK_PLUGINS = [remarkGfm]

const textOf = (node: React.ReactNode): string => {
    if (node === null || node === undefined || typeof node === 'boolean') return ''
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(textOf).join('')
    if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
        return textOf(node.props.children)
    }
    return ''
}

/** CP4-B: fenced code. Copy shows on hover, and always where there is no hover */
const CodeBox: React.FC<{ code: string }> = ({ code }) => (
    <div data-code-box className="group/code relative mb-2 last:mb-0">
        <pre className="overflow-x-auto chat-scrollbar rounded-[8px] border border-[#242323] bg-[#101010] px-2.5 py-2 pr-9 font-mono text-[12.5px] leading-[1.55] text-[#C4C3C2] whitespace-pre select-text">
            {code}
        </pre>
        <CopyButton
            getText={() => code}
            label="Copy code"
            className="absolute right-1.5 top-1.5 bg-[#101010] opacity-0 transition-opacity duration-100 group-hover/code:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        />
    </div>
)

const COMPONENTS: Components = {
    p: ({ children }) => (
        <p className="mb-2 text-[14px] leading-relaxed text-[#D1D0CF] last:mb-0 break-words">
            {children}
        </p>
    ),
    h1: ({ children }) => (
        <h2 className="mt-3.5 mb-1.5 text-[15px] font-medium text-[#E6E4E3] first:mt-0">
            {children}
        </h2>
    ),
    h2: ({ children }) => (
        <h2 className="mt-3.5 mb-1.5 text-[15px] font-medium text-[#E6E4E3] first:mt-0">
            {children}
        </h2>
    ),
    h3: ({ children }) => (
        <h3 className="mt-3 mb-1 text-[14px] font-medium text-[#E6E4E3] first:mt-0">{children}</h3>
    ),
    h4: ({ children }) => (
        <h4 className="mt-2 mb-1 text-[14px] font-medium text-[#E6E4E3] first:mt-0">{children}</h4>
    ),
    h5: ({ children }) => (
        <h4 className="mt-2 mb-1 text-[14px] font-medium text-[#E6E4E3] first:mt-0">{children}</h4>
    ),
    h6: ({ children }) => (
        <h4 className="mt-2 mb-1 text-[14px] font-medium text-[#E6E4E3] first:mt-0">{children}</h4>
    ),
    strong: ({ children }) => <strong className="font-semibold text-[#E6E4E3]">{children}</strong>,
    em: ({ children }) => <em className="italic text-[#C4C3C2]">{children}</em>,
    a: ({ href, children }) => (
        <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#87B2F4] underline-offset-2 hover:underline break-words"
        >
            {children}
        </a>
    ),
    ul: ({ children }) => (
        <ul className="mb-2 list-disc space-y-1 pl-5 text-[14px] leading-relaxed text-[#D1D0CF] marker:text-[#6D6C6B] last:mb-0">
            {children}
        </ul>
    ),
    ol: ({ children, start }) => (
        <ol
            start={start}
            className="mb-2 list-decimal space-y-1 pl-5 text-[14px] leading-relaxed text-[#D1D0CF] marker:text-[#6D6C6B] last:mb-0"
        >
            {children}
        </ol>
    ),
    li: ({ children }) => <li className="break-words pl-0.5">{children}</li>,
    blockquote: ({ children }) => (
        <blockquote className="mb-2 border-l-2 border-[#2A2928] pl-3 text-[#8E8D8C] last:mb-0">
            {children}
        </blockquote>
    ),
    hr: () => <hr className="my-3 border-0 border-t border-[#2A2928]" />,
    // inline code; a fenced block renders through `pre` below
    code: ({ children }) => (
        <code className="rounded-[5px] bg-[#202020] px-1.5 py-[2px] font-mono text-[13px] leading-tight text-[#EDEDED] break-words">
            {children}
        </code>
    ),
    pre: ({ children }) => <CodeBox code={textOf(children).replace(/\n$/, '')} />,
    table: ({ children }) => (
        <div className="mb-2 max-w-full overflow-x-auto last:mb-0">
            <table className="w-full border-collapse text-[13.5px] text-[#D1D0CF]">
                {children}
            </table>
        </div>
    ),
    th: ({ children, style }) => (
        <th
            style={style}
            className="border-b border-[#2A2928] px-2 py-1 text-left font-medium text-[#E6E4E3] whitespace-nowrap"
        >
            {children}
        </th>
    ),
    td: ({ children, style }) => (
        <td style={style} className="border-b border-[#242323] px-2 py-1 align-top">
            {children}
        </td>
    ),
    img: ({ src, alt }) => (
        <a
            href={typeof src === 'string' ? src : undefined}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#87B2F4] underline-offset-2 hover:underline"
        >
            {alt || 'Image'}
        </a>
    ),
}

const FENCE = /^ {0,3}(```|~~~)/
// a block that starts like this may belong to the one before it (a loose list, a table, a
// quote, an indented line): it is never cut off from it
const JOINS_PREVIOUS = /^(\s|[-*+] |\d+[.)] |\||>)/

/**
 * where a reply being written can be cut into parts that parse on their own: blank lines
 * outside a code fence. the text only grows, so a part, once cut, never changes.
 */
export const streamingCuts = (content: string): number[] => {
    const cuts = [0]
    let inFence = false
    let lineStart = 0
    let blankBefore = false
    while (lineStart <= content.length) {
        const end = content.indexOf('\n', lineStart)
        const lineEnd = end === -1 ? content.length : end
        const line = content.slice(lineStart, lineEnd)
        if (FENCE.test(line)) {
            if (!inFence && blankBefore) cuts.push(lineStart)
            inFence = !inFence
            blankBefore = false
        } else if (!inFence) {
            if (line.trim() === '') blankBefore = true
            else {
                if (blankBefore && lineStart > 0 && !JOINS_PREVIOUS.test(line)) {
                    cuts.push(lineStart)
                }
                blankBefore = false
            }
        }
        if (end === -1) break
        lineStart = end + 1
    }
    return cuts
}

const MarkdownPart: React.FC<{ text: string }> = React.memo(({ text }) => (
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
        {text}
    </ReactMarkdown>
))
MarkdownPart.displayName = 'MarkdownPart'

/** `streaming`: the text is still being written, so a mark cut off at its end is tidied */
export const ReplyMarkdown: React.FC<{ content: string; streaming?: boolean }> = React.memo(
    ({ content, streaming = false }) => {
        // while it is written, the reply renders in parts: the finished parts keep their
        // parse, and only the last one parses again on each frame (it was the whole reply).
        // each part keeps its key (its start), so a block that is done is never mounted
        // again and its fade-in plays once
        const parts = React.useMemo(() => {
            if (!streaming) return null
            const cuts = streamingCuts(content)
            return cuts.map((start, i) => {
                const isLast = i === cuts.length - 1
                const text = content.slice(start, isLast ? undefined : cuts[i + 1])
                return { start, text: isLast ? tidyStreamingMarkdown(text) : text }
            })
        }, [content, streaming])
        return (
            // MO7: while the reply is written, each new block of it fades in once (index.css)
            <div
                data-reply
                data-streaming={streaming ? 'true' : undefined}
                className="min-w-0 w-full font-sans select-text"
            >
                {parts ? (
                    parts.map((part) => <MarkdownPart key={part.start} text={part.text} />)
                ) : (
                    <MarkdownPart text={content} />
                )}
            </div>
        )
    }
)
ReplyMarkdown.displayName = 'ReplyMarkdown'
