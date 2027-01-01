import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { cpp } from '@codemirror/lang-cpp'
import { css } from '@codemirror/lang-css'
import { go } from '@codemirror/lang-go'
import { html } from '@codemirror/lang-html'
import { java } from '@codemirror/lang-java'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { php } from '@codemirror/lang-php'
import { python } from '@codemirror/lang-python'
import { rust } from '@codemirror/lang-rust'
import { sql } from '@codemirror/lang-sql'
import { yaml } from '@codemirror/lang-yaml'
import {
    bracketMatching,
    HighlightStyle,
    indentOnInput,
    indentUnit,
    StreamLanguage,
    syntaxHighlighting,
} from '@codemirror/language'
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile'
import { ruby } from '@codemirror/legacy-modes/mode/ruby'
import { shell } from '@codemirror/legacy-modes/mode/shell'
import { toml } from '@codemirror/legacy-modes/mode/toml'
import {
    closeSearchPanel,
    findNext,
    findPrevious,
    highlightSelectionMatches,
    search,
    searchPanelOpen,
    selectNextOccurrence,
    selectSelectionMatches,
} from '@codemirror/search'
import { Compartment, EditorState, type Extension, type Text } from '@codemirror/state'
import {
    crosshairCursor,
    drawSelection,
    EditorView,
    highlightActiveLine,
    highlightActiveLineGutter,
    highlightSpecialChars,
    keymap,
    rectangularSelection,
} from '@codemirror/view'
import { tags } from '@lezer/highlight'

import { changeBarsExtension } from './editorExtensions/changeBars'
import { flashExtension } from './editorExtensions/flash'
import { foldingExtension } from './editorExtensions/folding'
import { indentGuides } from './editorExtensions/indentGuides'
import { lineCardExtension } from './editorExtensions/lineCard'
import { rulerExtension } from './editorExtensions/ruler'
import { stickyHeader, stickyTheme } from './editorExtensions/stickyHeader'
import { wordCompletion } from './editorExtensions/words'

const fileName = (path: string) => path.split('/').pop()?.toLowerCase() ?? ''
const extensionOf = (name: string) =>
    name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''

/** the language of a file, from its name; none for plain text */
export const languageFor = (path: string): Extension => {
    const name = fileName(path)
    if (name === 'dockerfile' || name.startsWith('dockerfile.') || name.endsWith('.dockerfile')) {
        return StreamLanguage.define(dockerFile)
    }
    if (name === 'gemfile' || name === 'rakefile') return StreamLanguage.define(ruby)
    if (['.bashrc', '.zshrc', '.profile', '.bash_profile', '.envrc'].includes(name)) {
        return StreamLanguage.define(shell)
    }
    switch (extensionOf(name)) {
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
        case 'go':
            return go()
        case 'rs':
            return rust()
        case 'yml':
        case 'yaml':
            return yaml()
        case 'toml':
            return StreamLanguage.define(toml)
        case 'sql':
            return sql()
        case 'sh':
        case 'bash':
        case 'zsh':
            return StreamLanguage.define(shell)
        case 'java':
            return java()
        case 'c':
        case 'h':
        case 'cc':
        case 'cpp':
        case 'cxx':
        case 'hpp':
        case 'hh':
            return cpp()
        case 'php':
            return php()
        case 'rb':
        case 'rake':
        case 'gemspec':
            return StreamLanguage.define(ruby)
        default:
            return []
    }
}

/** the token colours of the Changes tab, so a file reads the same in both tabs */
export const highlightStyle = HighlightStyle.define([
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
            // no scrollbar along the bottom: long lines still scroll sideways (trackpad, Shift + wheel)
            scrollbarWidth: 'none',
        },
        '.cm-scroller::-webkit-scrollbar': { height: '0px' },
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
        '.cm-searchMatch': { backgroundColor: 'rgba(232, 192, 138, 0.2)', borderRadius: '2px' },
        '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'rgba(232, 192, 138, 0.45)' },
        // the find box is the Editor's own (CA9): CodeMirror's panel stays empty
        '.cm-panels': { display: 'none' },
        // CA1: the fold arrows show while the pointer is on the gutter, and on folded lines
        '.cm-foldGutter .cm-gutterElement': {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '16px',
            color: '#6B6A69',
            cursor: 'pointer',
        },
        '.cm-fold-marker': { display: 'flex', transition: 'opacity 120ms' },
        '.cm-fold-open': { opacity: '0' },
        '.cm-gutters:hover .cm-fold-open': { opacity: '1' },
        '.cm-foldGutter .cm-gutterElement:hover': { color: '#D6D5D4' },
        '.cm-fold-chip': {
            display: 'inline-block',
            margin: '0 4px',
            padding: '0 4px',
            borderRadius: '4px',
            backgroundColor: '#262626',
            color: '#8E8D8C',
            lineHeight: '1.35',
            cursor: 'pointer',
        },
        '.cm-fold-chip:hover': { color: '#EDEDEF' },
        // CA3: the change bars, left of the line numbers
        '.cm-change-gutter .cm-gutterElement': { width: '9px', padding: '0', position: 'relative' },
        '.cm-change-bar': {
            position: 'absolute',
            inset: '0 auto 0 3px',
            width: '3px',
            cursor: 'pointer',
        },
        '.cm-gutterElement:has(.cm-change-bar)': { cursor: 'pointer' },
        // a file that is only read has no cursor line
        '&.cm-reading .cm-cursorLayer': { display: 'none' },
        '.cm-change-added': { backgroundColor: '#73C991' },
        '.cm-change-modified': { backgroundColor: '#E2C08D' },
        '.cm-change-deleted': {
            top: '-3px',
            bottom: 'auto',
            width: '0',
            height: '0',
            borderTop: '3px solid transparent',
            borderBottom: '3px solid transparent',
            borderLeft: '5px solid #F48771',
        },
        // CA6 + U9-B: the suggestions in the session ⋯ menu look
        '.cm-tooltip': { border: 'none', backgroundColor: 'transparent' },
        '.cm-tooltip.cm-tooltip-autocomplete': {
            backgroundColor: '#1E1E1E',
            border: '1px solid #2E2D2C',
            borderRadius: '12px',
            padding: '4px',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.6)',
        },
        '.cm-tooltip.cm-tooltip-autocomplete > ul': {
            fontFamily: '"Geist Mono", ui-monospace, monospace',
            fontSize: '13px',
            maxHeight: '240px',
            minWidth: '180px',
        },
        '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
            padding: '3px 10px',
            borderRadius: '6px',
            color: '#D6D5D4',
            lineHeight: '1.6',
        },
        '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
            backgroundColor: '#2A2A2A',
            color: '#FFFFFF',
        },
        '.cm-completionMatchedText': { textDecoration: 'none', color: '#87B2F4' },
        '.cm-completionDetail': { color: '#7B7A79', fontStyle: 'normal', marginLeft: '8px' },
    },
    { dark: true }
)

/** the parts that change per file or setting */
export interface EditorCompartments {
    language: Compartment
    readOnly: Compartment
    indent: Compartment
    /** CA10 word wrap */
    wrap: Compartment
    /** the gutters and cards, and the desktop's guides, ruler, sticky lines and suggestions */
    layout: Compartment
}

export const createCompartments = (): EditorCompartments => ({
    language: new Compartment(),
    readOnly: new Compartment(),
    indent: new Compartment(),
    wrap: new Compartment(),
    layout: new Compartment(),
})

/** Tab and new lines indent the way the file does: a tab, or its number of spaces */
export const indentExtension = (indent: { tabs: boolean; size: number }): Extension => [
    indentUnit.of(indent.tabs ? '\t' : ' '.repeat(indent.size)),
    EditorState.tabSize.of(indent.tabs ? 4 : indent.size),
]

/**
 * T-A: a file is for reading until "Edit file". Reading has no cursor and no marked line; the
 * keys still work (⌘F, the arrows), so the text can have the focus
 */
export const readOnlyExtension = (readOnly: boolean): Extension =>
    readOnly
        ? [
              EditorState.readOnly.of(true),
              EditorView.editable.of(false),
              EditorView.contentAttributes.of({ tabindex: '0' }),
              EditorView.editorAttributes.of({ class: 'cm-reading' }),
          ]
        : [highlightActiveLine(), highlightActiveLineGutter()]

export const wrapExtension = (wrap: boolean): Extension => (wrap ? EditorView.lineWrapping : [])

/** what the editor asks of the Editor tab: the keys that open its own boxes, and more */
export interface EditorHost {
    /** ⌘S */
    onSave: () => void
    onChange: (view: EditorView) => void
    /** the cursor moved or the text changed (the status bar's Ln, Col) */
    onCursor?: (view: EditorView) => void
    /** ⌘F (CA9) */
    onFind?: () => void
    /** a click on a change bar (W-A) */
    onChangeBar?: (line: number) => void
    /** CodeMirror closed the find state (Esc in the code) */
    onFindClosed?: () => void
    /** ⌥Z (CA10) */
    onToggleWrap?: () => void
    /** ⌃G (LY5) */
    onGoToLine?: () => void
    /** the other open tabs' text, for the suggestions (CA6) */
    otherDocs?: () => Text[]
}

/** CA1-CA3, CA5-CA8, AG2: what the desktop editor has over the phone's (PH1-A) */
export const layoutExtension = (data: { isPhone: boolean; host: EditorHost }): Extension => {
    const { isPhone, host } = data
    const both = [changeBarsExtension(host.onChangeBar), flashExtension(), lineCardExtension()]
    if (isPhone) return both
    return [
        ...both,
        foldingExtension(),
        indentGuides(),
        rulerExtension(),
        stickyHeader(highlightStyle),
        stickyTheme,
        wordCompletion(host.otherDocs ?? (() => [])),
        // CA5: Alt-click adds a cursor, Alt+Shift drag picks a block
        EditorView.clickAddsSelectionRange.of((event) => event.altKey),
        rectangularSelection({ eventFilter: (event) => event.altKey && event.shiftKey }),
        crosshairCursor({ key: 'Alt' }),
    ]
}

/** the find keys: ⌘F opens the Editor's find box, F3 (⌘G) moves, Esc closes */
const findKeymap = (host: EditorHost) => [
    {
        key: 'Mod-f',
        preventDefault: true,
        run: () => {
            host.onFind?.()
            return Boolean(host.onFind)
        },
    },
    {
        key: 'F3',
        mac: 'Mod-g',
        run: findNext,
        shift: findPrevious,
        scope: 'editor search-panel',
        preventDefault: true,
    },
    { key: 'Escape', run: closeSearchPanel, scope: 'editor search-panel' },
    { key: 'Mod-Shift-l', run: selectSelectionMatches },
    { key: 'Mod-d', run: selectNextOccurrence, preventDefault: true },
]

/** the editor of the Editor tab */
export const editorExtensions = (data: {
    compartments: EditorCompartments
    path: string
    readOnly: boolean
    indent: { tabs: boolean; size: number }
    wrap: boolean
    /** layoutExtension for a phone or the desktop */
    layout: Extension
    host: EditorHost
}): Extension[] => {
    const { compartments, path, readOnly, indent, wrap, layout, host } = data
    const run = (callback?: () => void) => () => {
        if (!callback) return false
        callback()
        return true
    }
    return [
        compartments.layout.of(layout),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        bracketMatching(),
        // CA4: brackets and quotes close themselves; html and jsx tags too (their languages)
        closeBrackets(),
        highlightSelectionMatches(),
        search({ createPanel: () => ({ dom: document.createElement('div'), top: true }) }),
        syntaxHighlighting(highlightStyle),
        theme,
        keymap.of([
            { key: 'Mod-s', preventDefault: true, run: run(host.onSave) },
            { key: 'Alt-z', preventDefault: true, run: run(host.onToggleWrap) },
            { key: 'Ctrl-g', preventDefault: true, run: run(host.onGoToLine) },
            ...findKeymap(host),
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab,
        ]),
        EditorView.updateListener.of((update) => {
            if (update.docChanged) host.onChange(update.view)
            if (update.docChanged || update.selectionSet) host.onCursor?.(update.view)
            if (searchPanelOpen(update.startState) && !searchPanelOpen(update.state)) {
                host.onFindClosed?.()
            }
        }),
        compartments.language.of(languageFor(path)),
        compartments.readOnly.of(readOnlyExtension(readOnly)),
        compartments.indent.of(indentExtension(indent)),
        compartments.wrap.of(wrapExtension(wrap)),
    ]
}
