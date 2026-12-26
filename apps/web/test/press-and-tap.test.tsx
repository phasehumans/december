import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, describe, expect, test } from 'bun:test'
import React from 'react'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { render, screen, cleanup } = await import('@testing-library/react')
const { Button } = await import('../src/shared/components/ui/Button')
const { SheetRow } = await import('../src/shared/components/ui/BottomSheet')
const { iconButtonClass, primaryButtonClass } =
    await import('../src/shared/components/ui/buttonStyles')
const { listRowClass } = await import('../src/features/sessions/components/ListParts')
const { Switch } = await import('../src/features/connections/components/ConnectionsUi')
const { attachmentKey } = await import('../src/features/chat/lib/promptRequest')

// A1, A8 and A9 of the UI polish review: a tap on a phone shows (a press state), small controls
// take the tap on a larger area, and one kind of part has one value

const css = readFileSync(join(__dirname, '../src/index.css'), 'utf-8')

/** the colour a class string has after one variant, for example hover:bg-[#191919] */
const colourOf = (classes: string, variant: string) =>
    classes
        .split(/\s+/)
        .find((name) => name.startsWith(`${variant}:bg-`))
        ?.slice(variant.length + 1)

afterEach(() => cleanup())

describe('a press shows on a phone (A1)', () => {
    test('the white button and the filled and outline house buttons give under a press', () => {
        expect(primaryButtonClass.split(' ')).toContain('btn-press')
        for (const variant of ['primary', 'secondary', 'outline', 'danger'] as const) {
            render(<Button variant={variant}>{variant}</Button>)
            expect(screen.getByRole('button', { name: variant }).className).toContain('btn-press')
        }
    })

    test('an icon button, a ghost button and a list row take their hover colour under a press', () => {
        expect(colourOf(iconButtonClass, 'active')).toBe(colourOf(iconButtonClass, 'hover')!)
        expect(colourOf(listRowClass, 'active')).toBe(colourOf(listRowClass, 'hover')!)
        render(<Button variant="ghost">ghost</Button>)
        const ghost = screen.getByRole('button', { name: 'ghost' }).className
        expect(ghost).not.toContain('btn-press')
        expect(colourOf(ghost, 'active')).toBe(colourOf(ghost, 'hover')!)
    })

    test('the press is a scale of 0.96 in 80 ms, and a disabled button does not move', () => {
        expect(css).toMatch(/\.btn-press\s*\{[^}]*scale 80ms ease-out/)
        expect(css).toMatch(/\.btn-press:active:not\(:disabled\)\s*\{\s*scale: 0\.96;/)
    })
})

describe('tap areas on touch screens (A8)', () => {
    test('the larger area is for a finger only, and it is not a visible box', () => {
        const rule = css.slice(css.indexOf('@media (pointer: coarse)'))
        expect(rule).toMatch(/\.tap-area::before\s*\{/)
        const body = rule.slice(
            rule.indexOf('{', rule.indexOf('.tap-area::before')),
            rule.indexOf('}')
        )
        expect(body).toContain("content: ''")
        expect(body).toContain('position: absolute')
        expect(body).not.toMatch(/background|border/)
    })

    test('a switch keeps its size and has the larger area', () => {
        render(<Switch checked={false} onChange={() => undefined} label="Emails" />)
        const control = screen.getByRole('switch').className.split(' ')
        expect(control).toContain('tap-area')
        expect(control).toContain('relative')
        expect(control).toContain('h-5')
        expect(control).toContain('w-9')
    })

    test('a sheet row is 40px tall', () => {
        render(<SheetRow label="Editor" />)
        const row = screen.getByRole('button', { name: 'Editor' }).className.split(' ')
        expect(row).toContain('h-10')
        expect(row).not.toContain('h-9')
    })
})

describe('one thing, one value (A9)', () => {
    test('a list row has the hover speed of all other rows (150 ms, the default)', () => {
        expect(listRowClass).toContain('transition-colors')
        expect(listRowClass).not.toMatch(/duration-/)
    })

    test('a disabled button is 50% and has the plain arrow', () => {
        render(
            <Button variant="outline" disabled>
                Save
            </Button>
        )
        const button = screen.getByRole('button', { name: 'Save' }).className
        expect(button).toContain('disabled:opacity-50')
        expect(button).not.toContain('cursor-not-allowed')
    })
})

describe('the chips of the prompt box (A6)', () => {
    test('a file keeps its key, so a chip that stays does not fade in again', () => {
        const first = new File(['a'], 'notes.txt')
        const second = new File(['b'], 'notes.txt')
        const firstKey = attachmentKey(first)
        const secondKey = attachmentKey(second)
        // two files with one name: two keys
        expect(secondKey).not.toBe(firstKey)
        // the first file leaves the box: the second file has the key it had
        expect(attachmentKey(second)).toBe(secondKey)
        expect(attachmentKey(first)).toBe(firstKey)
    })
})
