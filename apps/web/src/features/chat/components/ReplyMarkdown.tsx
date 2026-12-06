import React from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { tidyStreamingMarkdown } from '@/features/chat/lib/streamingMarkdown'

/**
 * The agent's reply as markdown: headings, bold, italic, inline code, links, lists, tables
 * and quotes. Fenced code is plain mono text with its indentation and a thin grey rule: no
 * box, header, Copy or colours.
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

const COMPONENTS: Components = {
    p: ({ children }) => (
        <p className="mb-2 text-[14px] leading-relaxed text-[#D1D0CF] last:mb-0 break-words">
            {children}
        </p>
    ),
    h1: ({ children }) => (
        <h2 className="mt-3.5 mb-1.5 text-[14.5px] font-medium text-[#E6E4E3] first:mt-0">
            {children}
        </h2>
    ),
    h2: ({ children }) => (
        <h2 className="mt-3.5 mb-1.5 text-[14.5px] font-medium text-[#E6E4E3] first:mt-0">
            {children}
        </h2>
    ),
    h3: ({ children }) => (
        <h3 className="mt-3 mb-1 text-[14px] font-medium text-[#E6E4E3] first:mt-0">{children}</h3>
    ),
    h4: ({ children }) => (
        <h4 className="mt-2 mb-1 text-[13.5px] font-medium text-[#E6E4E3] first:mt-0">
            {children}
        </h4>
    ),
    h5: ({ children }) => (
        <h4 className="mt-2 mb-1 text-[13.5px] font-medium text-[#E6E4E3] first:mt-0">
            {children}
        </h4>
    ),
    h6: ({ children }) => (
        <h4 className="mt-2 mb-1 text-[13.5px] font-medium text-[#E6E4E3] first:mt-0">
            {children}
        </h4>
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
        <ul className="mb-2 list-disc space-y-1 pl-5 text-[14px] leading-relaxed text-[#B7B6B5] marker:text-[#6D6C6B] last:mb-0">
            {children}
        </ul>
    ),
    ol: ({ children, start }) => (
        <ol
            start={start}
            className="mb-2 list-decimal space-y-1 pl-5 text-[14px] leading-relaxed text-[#B7B6B5] marker:text-[#6D6C6B] last:mb-0"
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
    pre: ({ children }) => (
        <pre className="mb-2 overflow-x-auto border-l border-[#3A3938] py-0.5 pl-3 font-mono text-[13px] leading-[1.6] text-[#C4C3C2] whitespace-pre last:mb-0 select-text">
            {textOf(children).replace(/\n$/, '')}
        </pre>
    ),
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
        <td style={style} className="border-b border-[#222225] px-2 py-1 align-top">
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

/** `streaming`: the text is still being written, so a mark cut off at its end is tidied */
export const ReplyMarkdown: React.FC<{ content: string; streaming?: boolean }> = React.memo(
    ({ content, streaming = false }) => (
        <div data-reply className="min-w-0 w-full font-sans select-text">
            <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
                {streaming ? tidyStreamingMarkdown(content) : content}
            </ReactMarkdown>
        </div>
    )
)
ReplyMarkdown.displayName = 'ReplyMarkdown'
