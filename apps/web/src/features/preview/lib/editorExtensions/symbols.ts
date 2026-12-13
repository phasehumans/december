import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'

import type { EditorState } from '@codemirror/state'

type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>['resolveInner']>

/** one entry of ⌘⇧O (LS3-A) */
export interface EditorSymbol {
    name: string
    kind: 'function' | 'class' | 'interface' | 'type' | 'enum' | 'const' | 'method'
    line: number
    from: number
}

/** the node that names a declaration, by the node names of each language's grammar */
const NAME_NODES = new Set([
    'VariableDefinition',
    'TypeDefinition',
    'PropertyDefinition',
    'VariableName',
    'Identifier',
    'TypeIdentifier',
    'FieldIdentifier',
    'BoundIdentifier',
    'Definition',
    'Name',
])

/** lezer node names per language (TS/JS, Python, Go, Rust, Java, C/C++, PHP) and the kind */
const DECLARATIONS: Record<string, EditorSymbol['kind']> = {
    FunctionDeclaration: 'function',
    ClassDeclaration: 'class',
    InterfaceDeclaration: 'interface',
    TypeAliasDeclaration: 'type',
    EnumDeclaration: 'enum',
    MethodDeclaration: 'method',
    FunctionDefinition: 'function',
    ClassDefinition: 'class',
    FunctionItem: 'function',
    StructItem: 'class',
    EnumItem: 'enum',
    TraitItem: 'interface',
    TypeItem: 'type',
    TypeSpec: 'type',
    MethodDecl: 'method',
    FunctionDecl: 'function',
    ConstructorDeclaration: 'method',
}

const nameOfNode = (
    state: EditorState,
    node: SyntaxNode
): { name: string; from: number } | null => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
        if (NAME_NODES.has(child.name)) {
            return { name: state.sliceDoc(child.from, child.to), from: child.from }
        }
    }
    // a C function: the name sits in its FunctionDeclarator
    const declarator = node.getChild('FunctionDeclarator')
    const inner = declarator?.firstChild
    if (inner && NAME_NODES.has(inner.name)) {
        return { name: state.sliceDoc(inner.from, inner.to), from: inner.from }
    }
    return null
}

/** a top level `const x = ...` (also exported); local variables are left out */
const isTopLevel = (node: SyntaxNode) => {
    const parent = node.parent
    if (!parent) return true
    if (parent.name === 'Script' || parent.name === 'Program' || parent.name === 'Module') {
        return true
    }
    return parent.name === 'ExportDeclaration' && isTopLevel(parent)
}

/** a plain-word guess when the language has no grammar here: `function x`, `def x`, ... */
const FALLBACK =
    /^\s*(?:export\s+)?(?:pub\s+)?(?:async\s+)?(def|class|function|func|fn|struct|interface|type|enum|trait|module)\s+([A-Za-z_$][\w$]*)/

const fallbackSymbols = (state: EditorState): EditorSymbol[] => {
    const symbols: EditorSymbol[] = []
    for (let number = 1; number <= state.doc.lines; number += 1) {
        const line = state.doc.line(number)
        const match = FALLBACK.exec(line.text)
        if (!match) continue
        const word = match[1]
        const kind: EditorSymbol['kind'] =
            word === 'class' || word === 'struct' || word === 'module'
                ? 'class'
                : word === 'interface' || word === 'trait'
                  ? 'interface'
                  : word === 'type'
                    ? 'type'
                    : word === 'enum'
                      ? 'enum'
                      : 'function'
        symbols.push({
            name: match[2],
            kind,
            line: number,
            from: line.from + line.text.indexOf(match[2], match[0].length - match[2].length),
        })
    }
    return symbols
}

/**
 * LS3-A: the functions, classes, interfaces, types, enums, methods and top level consts of
 * a file, from its syntax tree, in the order they come
 */
export const documentSymbols = (state: EditorState): EditorSymbol[] => {
    const tree = ensureSyntaxTree(state, state.doc.length, 400) ?? syntaxTree(state)
    if (tree.length === 0 || tree.type.name === '') return fallbackSymbols(state)
    const symbols: EditorSymbol[] = []
    tree.iterate({
        enter: (ref) => {
            const node = ref.node
            const kind = DECLARATIONS[node.name]
            if (kind) {
                const named = nameOfNode(state, node)
                if (named) {
                    symbols.push({
                        ...named,
                        kind,
                        line: state.doc.lineAt(named.from).number,
                    })
                }
                return
            }
            if (node.name === 'VariableDeclaration' && isTopLevel(node)) {
                for (let child = node.firstChild; child; child = child.nextSibling) {
                    if (child.name !== 'VariableDefinition') continue
                    const name = state.sliceDoc(child.from, child.to)
                    // an arrow function in a const is a function (after its type, if any)
                    let value = child.nextSibling
                    while (value && value.name !== 'Equals') value = value.nextSibling
                    value = value?.nextSibling ?? null
                    symbols.push({
                        name,
                        kind:
                            value?.name === 'ArrowFunction' || value?.name === 'FunctionExpression'
                                ? 'function'
                                : 'const',
                        line: state.doc.lineAt(child.from).number,
                        from: child.from,
                    })
                }
            }
        },
    })
    return symbols.length > 0 ? symbols : fallbackSymbols(state)
}
