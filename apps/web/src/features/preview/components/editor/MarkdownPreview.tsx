import React from 'react'

import { ReplyMarkdown } from '@/features/chat/components/ReplyMarkdown'

/** FL2-A: a markdown file rendered with the chat's renderer, in place of its text */
export const MarkdownPreview: React.FC<{ text: string }> = ({ text }) => (
    <div
        data-testid="editor-markdown-preview"
        className="flex-1 min-h-0 overflow-y-auto px-6 py-5 [scrollbar-width:thin] [scrollbar-color:#333_transparent]"
    >
        <div className="max-w-[720px] mx-auto">
            <ReplyMarkdown content={text} />
        </div>
    </div>
)
