// Loaded before every web test file (bunfig.toml `[test] preload`). A DOM node prints as one
// short line in a test message, for example <input aria-label="Password" type="password">.
//
// Without this, bun 1.3.14 prints the whole happy-dom object behind a node when a check on
// the node fails: the node, its document, the window and all that the window holds. One
// failed `expect(node).toBeNull()` on the sign-in page made a message of 900 million
// characters and used 2.4 GB. In a `waitFor` that repeats on each try, so a full run of the
// suite ran out of memory and bun crashed. A failed `expect(node).toBe(other)` could also
// not throw at all, and then the test passed when it must fail.
//
// Not covered on bun 1.3.14: a failed `toEqual` on nodes, and a failed
// `toHaveBeenCalledWith` on a call that got an event. Those messages do not use this
// printer. bun 1.5.0 prints all of these short without help.
import { beforeAll, beforeEach } from 'bun:test'

/** bun reads this key when it prints a value, in `console.log` and in most test messages */
const PRINT = Symbol.for('nodejs.util.inspect.custom')

/** the longest line a node prints: a class list can have hundreds of characters */
const MAX_LENGTH = 200

const ELEMENT_NODE = 1
const TEXT_NODE = 3

const cut = (line: string) => (line.length > MAX_LENGTH ? `${line.slice(0, MAX_LENGTH)}...` : line)

function printNode(this: Node): string {
    try {
        if (this.nodeType === ELEMENT_NODE) {
            const element = this as Element
            const attributes = Array.from(element.attributes)
                .map((attribute) => ` ${attribute.name}="${attribute.value}"`)
                .join('')
            return `${cut(`<${element.tagName.toLowerCase()}${attributes}`)}>`
        }
        if (this.nodeType === TEXT_NODE) {
            return `#text "${cut(this.textContent ?? '')}"`
        }
        // #document, #comment, #document-fragment
        return this.nodeName
    } catch {
        // the prototype itself has no node behind it: its getters throw
        return '[Node]'
    }
}

/** a test file adds the DOM itself (GlobalRegistrator.register), so this runs again later */
const setShortPrint = () => {
    const prototype = (globalThis as { Node?: { prototype: object } }).Node?.prototype
    if (!prototype || Object.hasOwn(prototype, PRINT)) {
        return
    }
    Object.defineProperty(prototype, PRINT, {
        value: printNode,
        configurable: true,
        writable: true,
    })
}

setShortPrint()
beforeAll(setShortPrint)
beforeEach(setShortPrint)
