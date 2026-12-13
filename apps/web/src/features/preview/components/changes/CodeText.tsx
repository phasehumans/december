import React from 'react'

import type { Range } from '@/features/preview/utils/diffView'

// quiet code colours (C4-B): no red or green, so the row tint alone says added or deleted
const TOKEN_RE =
    /(<\/?[A-Za-z0-9_]+|=>|[A-Za-z0-9_$]+(?=\()|'[^']*'|"[^"]*"|`[^`]*`|\b(?:import|from|export|const|let|var|return|function|def|class|type|interface|if|else|switch|case|default|async|await|new|throw|try|catch|for|while)\b|\b(?:true|false|null|undefined)\b|\b\d+\b|[A-Za-z0-9_$]+|\s+|[^\s\w])/g
const KEYWORD_RE =
    /^(import|from|export|const|let|var|return|function|def|class|type|interface|if|else|switch|case|default|async|await|new|throw|try|catch|for|while)$/

const colourOf = (token: string): string | null => {
    if (/^<\/?[A-Za-z0-9_]+$/.test(token)) return 'text-[#87B2F4]'
    if (KEYWORD_RE.test(token) || /^(true|false|null|undefined)$/.test(token)) {
        return 'text-[#C4A7E7]'
    }
    if (/^('[^']*'|"[^"]*"|`[^`]*`|\d+)$/.test(token)) return 'text-[#E8C08A]'
    return null
}

/** quiet code colours; the PR tab's Files changed uses them too */
export const CodeTokens: React.FC<{ text: string }> = ({ text }) => {
    const tokens = text.match(TOKEN_RE) || [text]
    return (
        <>
            {tokens.map((token, index) => {
                // a name right before "(" is a call
                const next = tokens[index + 1]
                const colour =
                    colourOf(token) ??
                    (next === '(' && /^[A-Za-z_$][\w$]*$/.test(token) ? 'text-[#87B2F4]' : null)
                return colour ? (
                    <span key={index} className={colour}>
                        {token}
                    </span>
                ) : (
                    <React.Fragment key={index}>{token}</React.Fragment>
                )
            })}
        </>
    )
}

/** a line of code; `marks` are the changed words of an edited line (DV2) */
export const CodeText: React.FC<{
    text: string
    marks?: Range[]
    tone?: 'added' | 'deleted'
}> = ({ text, marks, tone }) => {
    const mark = marks?.[0]
    if (!mark || !tone || mark.end <= mark.start) return <CodeTokens text={text} />
    return (
        <>
            <CodeTokens text={text.slice(0, mark.start)} />
            <span
                data-testid="word-mark"
                className={
                    tone === 'added' ? 'rounded-[2px] bg-[#2E6A47]' : 'rounded-[2px] bg-[#7A3333]'
                }
            >
                <CodeTokens text={text.slice(mark.start, mark.end)} />
            </span>
            <CodeTokens text={text.slice(mark.end)} />
        </>
    )
}
