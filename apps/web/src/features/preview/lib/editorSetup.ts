import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import {
    bracketMatching,
    HighlightStyle,
    indentOnInput,
    indentUnit,
    syntaxHighlighting,
} from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import {
    drawSelection,
    EditorView,
    highlightActiveLine,
    highlightActiveLineGutter,
    highlightSpecialChars,
    keymap,
    lineNumbers,
} from '@codemirror/view'
import { tags } from '@lezer/highlight'

/** the language of a file, from its name; none for plain text */
export const languageFor = (path: string): Extension => {
    const name = path.split('/').pop()?.toLowerCase() ?? ''
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
    switch (ext) {
        case 'ts':
        case 'mts':
        case 'cts':
            return javascript({ typescript: true })
        case 'tsx':
            return javascript({ typescript: true, jsx: true })
        case 'js':
        case 'mjs':
        case 'cjs':
        case 'jsx':
            return javascript({ jsx: true })
        case 'css':
        case 'scss':
            return css()
        case 'html':
        case 'htm':
        case 'astro':
        case 'vue':
        case 'svelte':
            return html()
        case 'json':
        case 'jsonc':
            return json()
        case 'md':
        case 'mdx':
            return markdown()
        case 'py':
            return python()
        default:
            return []
    }
}

/** the token colours of the Changes tab, so a file reads the same in both tabs */
const highlightStyle = HighlightStyle.define([
    {
        tag: [tags.keyword, tags.modifier, tags.operatorKeyword, tags.controlKeyword],
        color: '#C4A7E7',
    },
    {
        tag: [tags.string, tags.special(tags.string), tags.regexp, tags.number, tags.bool],
        color: '#E8C08A',
    },
    { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: '#7B7A79' },
    { tag: [tags.typeName, tags.className, tags.tagName, tags.namespace], color: '#87B2F4' },
    { tag: [tags.attributeName, tags.propertyName], color: '#D6D5D4' },
    { tag: [tags.heading], color: '#EDEDEF', fontWeight: '600' },
    { tag: [tags.link, tags.url], color: '#87B2F4' },
    { tag: [tags.invalid], color: '#F87171' },
])

const theme = EditorView.theme(
    {
        '&': {
            height: '100%',
            color: '#D6D5D4',
            backgroundColor: 'transparent',
            fontSize: '12.5px',
        },
        '&.cm-focused': { outline: 'none' },
        '.cm-scroller': {
            fontFamily: '"Geist Mono", ui-monospace, monospace',
            lineHeight: '1.65',
        },
        '.cm-content': { padding: '8px 0', caretColor: '#FFFFFF' },
        '.cm-line': { padding: '0 24px 0 4px' },
        '.cm-gutters': {
            backgroundColor: 'var(--ws-bg, #191919)',
            color: '#6B7280',
            border: 'none',
        },
        '.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 12px', fontSize: '12px' },
        '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.025)' },
        '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#B9B8B6' },
        '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#FFFFFF', borderLeftWidth: '1.5px' },
        '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection':
            { backgroundColor: '#2A3447' },
        '.cm-selectionMatch': { backgroundColor: 'rgba(135, 178, 244, 0.12)' },
        '.cm-matchingBracket': { backgroundColor: 'rgba(255, 255, 255, 0.08)', outline: 'none' },
        '.cm-searchMatch': { backgroundColor: 'rgba(232, 192, 138, 0.2)' },
        '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'rgba(232, 192, 138, 0.4)' },
        '.cm-panels': {
            backgroundColor: '#1E1E1E',
            color: '#D6D5D4',
            borderColor: '#242323',
        },
        '.cm-panels.cm-panels-top': { borderBottom: '1px solid #242323' },
        '.cm-panel.cm-search': {
            padding: '6px 10px',
            fontFamily: 'Geist, ui-sans-serif, sans-serif',
            fontSize: '12.5px',
        },
        '.cm-panel.cm-search input, .cm-panel.cm-search button': {
            fontSize: '12.5px',
            borderRadius: '6px',
        },
        '.cm-textfield': {
            backgroundColor: '#141414',
            border: '1px solid #2A2928',
            color: '#EDEDEF',
            padding: '2px 6px',
        },
        '.cm-button': {
            backgroundImage: 'none',
            backgroundColor: '#262626',
            border: 'none',
            color: '#D6D5D4',
            padding: '2px 8px',
        },
        '.cm-panel.cm-search label': { color: '#8F8E8D' },
        '.cm-panel.cm-search [name=close]': { color: '#8F8E8D' },
    },
    { dark: true }
)

/** the parts that change per file: its language, its indent and whether it can be typed in */
export interface EditorCompartments {
    language: Compartment
    readOnly: Compartment
    indent: Compartment
}

export const createCompartments = (): EditorCompartments => ({
    language: new Compartment(),
    readOnly: new Compartment(),
    indent: new Compartment(),
})

/** Tab and new lines indent the way the file does: a tab, or its number of spaces */
export const indentExtension = (indent: { tabs: boolean; size: number }): Extension => [
    indentUnit.of(indent.tabs ? '\t' : ' '.repeat(indent.size)),
    EditorState.tabSize.of(indent.tabs ? 4 : indent.size),
]

export const readOnlyExtension = (readOnly: boolean): Extension => [
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
]

/** the editor of the Editor tab. onSave runs on ⌘S / Ctrl+S */
export const editorExtensions = (data: {
    compartments: EditorCompartments
    path: string
    readOnly: boolean
    indent: { tabs: boolean; size: number }
    onSave: () => void
    onChange: (view: EditorView) => void
    /** the cursor moved or the text changed (the status bar's Ln, Col) */
    onCursor?: (view: EditorView) => void
}): Extension[] => {
    const { compartments, path, readOnly, indent, onSave, onChange, onCursor } = data
    return [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        syntaxHighlighting(highlightStyle),
        theme,
        keymap.of([
            {
                key: 'Mod-s',
                preventDefault: true,
                run: () => {
                    onSave()
                    return true
                },
            },
            ...defaultKeymap,
            ...historyKeymap,
            ...searchKeymap,
            indentWithTab,
        ]),
        EditorView.updateListener.of((update) => {
            if (update.docChanged) onChange(update.view)
            if (update.docChanged || update.selectionSet) onCursor?.(update.view)
        }),
        compartments.language.of(languageFor(path)),
        compartments.readOnly.of(readOnlyExtension(readOnly)),
        compartments.indent.of(indentExtension(indent)),
    ]
}
