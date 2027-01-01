import { describe, expect, test } from 'bun:test'

import {
    cardLineOf,
    changeGroups,
    changePrompts,
    diffWithoutFile,
    editStepsOf,
    groupAtLine,
    textWithoutChanges,
    workingStepOf,
} from '../src/features/preview/lib/editorChanges'
import { parseUnifiedGitDiff } from '../src/features/preview/utils/diffParser'

import type { Message } from '../src/features/chat/types'

const BEFORE = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\n'
const AFTER = 'zero\none\ntwo\n3\nfour\nfive\nsix\nseven\nnine\n'
const DIFF = `diff --git a/src/a.txt b/src/a.txt
--- a/src/a.txt
+++ b/src/a.txt
@@ -1,9 +1,9 @@
+zero
 one
 two
-three
+3
 four
 five
 six
 seven
-eight
 nine
`
const fileOf = (diff: string) => parseUnifiedGitDiff(diff)[0]!

const message = (data: Partial<Message> & { id: string }): Message => ({
    role: 'assistant',
    content: '',
    ...data,
})
const step = (id: string, toolName: string, toolInput: unknown, status = 'success') =>
    ({ type: 'command', toolCallId: id, toolName, toolInput, status, output: 'ok' }) as never

describe('change groups', () => {
    test('added, changed and deleted lines, with the line of each card', () => {
        const groups = changeGroups(fileOf(DIFF))
        expect(groups).toEqual([
            { from: 1, to: 1, oldLines: [], newLines: ['zero'] },
            { from: 4, to: 4, oldLines: ['three'], newLines: ['3'] },
            { from: 9, to: 8, oldLines: ['eight'], newLines: [] },
        ])
        expect(groups.map((group) => cardLineOf(group))).toEqual([1, 4, 8])
        expect([1, 2, 4, 9].map((line) => groupAtLine(groups, line, 9))).toEqual([0, -1, 1, 2])
    })

    test('the card of a long group is at the line that was clicked', () => {
        const group = { from: 1, to: 90, oldLines: [], newLines: [] }
        expect(cardLineOf(group, 40)).toBe(40)
        expect(cardLineOf(group)).toBe(1)
    })

    test('a diff from chat steps has no real line numbers: no groups', () => {
        const file = { ...fileOf(DIFF), diff: '-three\n+3' }
        expect(changeGroups(file)).toEqual([])
    })
})

describe('undo', () => {
    test('all changes, or one of them', () => {
        const file = fileOf(DIFF)
        expect(textWithoutChanges(AFTER, file)).toBe(BEFORE)
        expect(textWithoutChanges(AFTER, file, 1)).toBe(AFTER.replace('3\n', 'three\n'))
        expect(textWithoutChanges(AFTER, file, 2)).toBe(AFTER.replace('nine', 'eight\nnine'))
    })

    test('a text that changed since the diff is refused', () => {
        expect(textWithoutChanges(AFTER.replace('3\n', 'III\n'), fileOf(DIFF))).toBeNull()
        expect(textWithoutChanges('', fileOf(DIFF))).toBeNull()
    })

    test('the line break at the end comes back or goes', () => {
        const file = fileOf(
            'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,2 +1,2 @@\n one\n-two\n\\ No newline at end of file\n+2\n'
        )
        expect(textWithoutChanges('one\n2\n', file)).toBe('one\ntwo')
        const other = fileOf(
            'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,2 +1,2 @@\n one\n-two\n+2\n\\ No newline at end of file\n'
        )
        expect(textWithoutChanges('one\n2', other)).toBe('one\ntwo\n')
    })

    test('lines deleted at the end come back; Windows line breaks stay', () => {
        const file = fileOf(
            'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,3 +1,1 @@\n one\n-two\n-three\n'
        )
        expect(textWithoutChanges('one\n', file)).toBe('one\ntwo\nthree\n')
        expect(textWithoutChanges('one\r\n', file)).toBe('one\r\ntwo\r\nthree\r\n')
    })

    test('lines that were only deleted do not come back two times', () => {
        const file = fileOf(DIFF)
        const once = textWithoutChanges(AFTER, file, 2)!
        expect(textWithoutChanges(once, file, 2)).toBeNull()
        const end = fileOf('diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,2 +1 @@\n one\n-two\n')
        expect(textWithoutChanges('one\n', end)).toBe('one\ntwo\n')
        expect(textWithoutChanges('one\ntwo\n', end)).toBeNull()
    })

    test('an emptied file gets its last line break back', () => {
        const file = fileOf('diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,2 +0,0 @@\n-a\n-b\n')
        expect(textWithoutChanges('', file)).toBe('a\nb\n')
    })

    test('each line keeps its own line break', () => {
        const mixed = AFTER.replace('five\n', 'five\r\n')
        expect(textWithoutChanges(mixed, fileOf(DIFF), 1)).toBe(mixed.replace('3\n', 'three\n'))
    })

    test('a file is taken out of the diff by its whole path', () => {
        const two = `${DIFF}diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b\n`
        expect(parseUnifiedGitDiff(diffWithoutFile(two, 'a.txt')).map((f) => f.filePath)).toEqual([
            'src/a.txt',
        ])
    })
})

describe('the message behind a change', () => {
    const messages = [
        message({ id: 'u1', role: 'user', content: 'Add zero and use digits', createdAt: '2027' }),
        message({
            id: 'a1',
            blocks: [
                step('t1', 'edit_file', {
                    path: '/workspace/src/a.txt',
                    edits: [
                        { oldText: 'one', newText: 'zero\none' },
                        { oldText: 'three', newText: '3' },
                    ],
                }),
            ],
        }),
        message({ id: 'u2', role: 'user', content: 'Remove eight' }),
        message({
            id: 'a2',
            blocks: [
                step(
                    't2',
                    'edit_file',
                    { path: 'src/a.txt', oldText: 'nine', newText: '9' },
                    'error'
                ),
                step('t3', 'write_file', { path: 'src/a.txt', content: AFTER }),
            ],
        }),
    ]

    test('the step that wrote a line, also after a later rewrite of the whole file', () => {
        const groups = changeGroups(fileOf(DIFF)).slice(0, 2)
        const prompts = changePrompts({ steps: editStepsOf(messages), path: 'src/a.txt', groups })
        expect(prompts.map((prompt) => prompt?.id)).toEqual(['u1', 'u1'])
    })

    test('a deleted line: the step that took it out', () => {
        const steps = editStepsOf([
            messages[2]!,
            message({
                id: 'a3',
                blocks: [
                    step('t4', 'edit', { path: 'src/a.txt', oldText: 'eight\n', newText: '' }),
                ],
            }),
        ])
        const groups = changeGroups(fileOf(DIFF)).slice(2)
        expect(changePrompts({ steps, path: 'src/a.txt', groups })[0]?.text).toBe('Remove eight')
    })

    test('no edit step has the line: no message', () => {
        const groups = changeGroups(fileOf(DIFF))
        expect(changePrompts({ steps: [], path: 'src/a.txt', groups })).toEqual([null, null, null])
    })

    test('the same list while only text streams; the working file is of this turn', () => {
        const first = editStepsOf(messages)
        const streamed = [...messages.slice(0, 3), { ...messages[3]!, content: 'more' }]
        expect(editStepsOf(streamed)).toBe(first)
        expect(workingStepOf(first, streamed)?.id).toBe('t3')
        const next = [...streamed, message({ id: 'u3', role: 'user', content: 'next' })]
        expect(workingStepOf(editStepsOf(next), next)).toBeNull()
    })
})
