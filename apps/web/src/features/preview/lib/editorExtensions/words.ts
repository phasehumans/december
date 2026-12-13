import {
    acceptCompletion,
    autocompletion,
    completionKeymap,
    type Completion,
    type CompletionContext,
    type CompletionResult,
} from '@codemirror/autocomplete'
import { EditorState, Prec, type Extension, type Text } from '@codemirror/state'
import { keymap } from '@codemirror/view'

const WORD = /[\p{L}\p{N}_$]{3,}/gu
const MAX_WORDS = 3000
const MIN_TYPED = 2
// the open file is read this far around the cursor
const AROUND = 100_000

/** the distinct words of a text (3+ letters, digits, _ or $; not a number), in order */
export const wordsOf = (text: string): string[] => {
    const words = new Set<string>()
    for (const match of text.matchAll(WORD)) {
        if (/^\d/.test(match[0])) continue
        words.add(match[0])
        if (words.size >= MAX_WORDS) break
    }
    return [...words]
}

// the other tabs' words are read once per text
const docWords = new WeakMap<Text, string[]>()
const wordsOfDoc = (doc: Text) => {
    const cached = docWords.get(doc)
    if (cached) return cached
    const words = wordsOf(doc.sliceString(0, Math.min(doc.length, AROUND * 2)))
    docWords.set(doc, words)
    return words
}

/**
 * CA6-A: a completion source of the words of the open file and of the other open tabs'
 * text, from 2 typed letters. `otherDocs` gives the other tabs' text when asked.
 */
export const openTabWords =
    (otherDocs: () => Text[]) =>
    (context: CompletionContext): CompletionResult | null => {
        const word = context.matchBefore(/[\p{L}\p{N}_$]+/u)
        if (!word) return null
        if (word.to - word.from < MIN_TYPED && !context.explicit) return null
        const typed = word.text
        const doc = context.state.doc
        const around = doc.sliceString(
            Math.max(0, context.pos - AROUND),
            Math.min(doc.length, context.pos + AROUND)
        )
        const seen = new Set<string>([typed])
        const options: Completion[] = []
        for (const words of [wordsOf(around), ...otherDocs().map(wordsOfDoc)]) {
            for (const candidate of words) {
                if (seen.has(candidate)) continue
                seen.add(candidate)
                options.push({ label: candidate })
            }
        }
        if (options.length === 0) return null
        return { from: word.from, options, validFor: /^[\p{L}\p{N}_$]*$/u }
    }

/**
 * CA6-A: suggestions as you type: the words of the open tabs next to what the language
 * gives (html, css, ...). Tab or Enter takes one.
 */
export const wordCompletion = (otherDocs: () => Text[]): Extension => [
    autocompletion({ activateOnTypingDelay: 80, icons: false, maxRenderedOptions: 50 }),
    EditorState.languageData.of(() => [{ autocomplete: openTabWords(otherDocs) }]),
    Prec.highest(keymap.of([{ key: 'Tab', run: acceptCompletion }, ...completionKeymap])),
]
