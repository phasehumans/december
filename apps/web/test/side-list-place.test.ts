import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, describe, expect, test } from 'bun:test'

import {
    EDGE_GAP,
    SIDE_GAP,
    SIDE_MAX_HEIGHT,
    SIDE_WIDTH,
    needsStack,
    placeStack,
    visibleBox,
} from '../src/features/home/lib/sideListPlace'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

afterEach(() => {
    document.body.innerHTML = ''
})

const rect = (left: number, top: number, right: number, bottom: number) =>
    ({
        left,
        top,
        right,
        bottom,
        width: right - left,
        height: bottom - top,
        x: left,
        y: top,
    }) as DOMRect

// a session at 1024 x 768: the chat column ends at 492, the + menu is over the prompt box
const chatColumn = { top: 44, left: 56, right: 492, bottom: 768 }
const menu = { top: 489, bottom: 705, left: 79 }

describe('the side list of a prompt box menu', () => {
    test('the room beside the menu is measured in the chat column, not in the window', () => {
        const menuRight = menu.left + 230
        // the window has room for a list beside the menu, the chat column does not
        expect(needsStack(menuRight, { top: 0, left: 0, right: 1024, bottom: 768 })).toBe(false)
        expect(needsStack(menuRight, chatColumn)).toBe(true)
    })

    test('with too little room under the menu the list opens over it and stays in the box', () => {
        const place = placeStack(menu, chatColumn)
        expect(place.isAbove).toBe(true)
        expect(place.maxHeight).toBe(SIDE_MAX_HEIGHT)
        // the list ends over the first row of the menu and starts under the top of the box
        const bottom = menu.top - SIDE_GAP
        expect(bottom - place.maxHeight).toBeGreaterThanOrEqual(chatColumn.top + EDGE_GAP)
        // and its right edge is inside the column
        expect(menu.left + place.left + SIDE_WIDTH).toBeLessThanOrEqual(chatColumn.right - EDGE_GAP)
    })

    test('the list over the menu is only as high as the room that is there', () => {
        const place = placeStack(
            { top: 244, bottom: 460, left: 79 },
            { ...chatColumn, bottom: 500 }
        )
        expect(place.isAbove).toBe(true)
        expect(place.maxHeight).toBe(244 - SIDE_GAP - chatColumn.top - EDGE_GAP)
    })

    test('with room under the menu the list opens under it, as before', () => {
        const place = placeStack(
            { top: 100, bottom: 316, left: 16 },
            { top: 0, left: 0, right: 390, bottom: 797 }
        )
        expect(place.isAbove).toBe(false)
        expect(place.maxHeight).toBe(SIDE_MAX_HEIGHT)
        expect(place.left).toBe(24)
    })

    test('in a column as narrow as the menu the list moves left to stay inside', () => {
        const narrow = { top: 44, left: 56, right: 316, bottom: 768 }
        const place = placeStack(menu, narrow)
        expect(menu.left + place.left + SIDE_WIDTH).toBe(narrow.right - EDGE_GAP)
        expect(menu.left + place.left).toBeGreaterThanOrEqual(narrow.left + EDGE_GAP)
    })

    test('the box is the window cut by each parent that hides what passes its edge', () => {
        document.body.innerHTML =
            '<div id="page"><div id="column" style="overflow-x: hidden; overflow-y: hidden"><div id="plain"><div id="menu"></div></div></div></div>'
        const column = document.getElementById('column') as HTMLElement
        column.getBoundingClientRect = () => rect(56, 44, 492, 768)
        const box = visibleBox(document.getElementById('menu') as HTMLElement)
        expect(box).toEqual({ top: 44, left: 56, right: 492, bottom: window.innerHeight })
    })

    test('a page with no such parent gives the window', () => {
        document.body.innerHTML = '<div><div id="menu"></div></div>'
        const box = visibleBox(document.getElementById('menu') as HTMLElement)
        expect(box).toEqual({
            top: 0,
            left: 0,
            right: window.innerWidth,
            bottom: window.innerHeight,
        })
    })
})
