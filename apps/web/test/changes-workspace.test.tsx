import { describe, it, expect, beforeEach } from 'bun:test'

import { useAppStore } from '../src/app/store'
import { extractSessionFileDiffs } from '../src/features/preview/utils/diffParser'

import type { Message } from '../src/features/chat/types'

describe('Ticket #391: Interactive Changes Workspace', () => {
    beforeEach(() => {
        useAppStore.setState({
            messages: [],
        })
    })

    it('extracts diffs accurately from multiple file_change blocks', () => {
        const messages: Message[] = [
            {
                id: 'm1',
                role: 'assistant',
                content: '',
                blocks: [
                    {
                        type: 'file_change',
                        filePath: 'src/components/Header.tsx',
                        action: 'modified',
                        diff: '@@ -1,3 +1,4 @@\n-import React from "react"\n+import React, { useState } from "react"\n+import { Logo } from "./Logo"',
                    },
                    {
                        type: 'file_change',
                        filePath: 'src/index.css',
                        action: 'modified',
                        diff: '@@ -10,2 +10,3 @@\n-color: red;\n+color: blue;',
                    },
                ],
            },
        ]

        const diffs = extractSessionFileDiffs(messages)
        expect(diffs).toHaveLength(2)
        expect(diffs[0].filePath).toBe('src/components/Header.tsx')
        expect(diffs[0].additions).toBe(2)
        expect(diffs[0].deletions).toBe(1)

        expect(diffs[1].filePath).toBe('src/index.css')
        expect(diffs[1].additions).toBe(1)
        expect(diffs[1].deletions).toBe(1)
    })

    it('extracts diffs from command blocks with replace_file_content and write_to_file', () => {
        const messages: Message[] = [
            {
                id: 'm2',
                role: 'assistant',
                content: '',
                blocks: [
                    {
                        type: 'command',
                        toolCallId: 't1',
                        toolName: 'replace_file_content',
                        toolInput: {
                            TargetFile: 'src/App.tsx',
                            TargetContent: 'const oldVal = 1',
                            ReplacementContent: 'const newVal = 2',
                        },
                        status: 'success',
                    },
                ],
            },
        ]

        const diffs = extractSessionFileDiffs(messages)
        expect(diffs).toHaveLength(1)
        expect(diffs[0].filePath).toBe('src/App.tsx')
        expect(diffs[0].action).toBe('modified')
        expect(diffs[0].diff).toContain('-const oldVal = 1')
        expect(diffs[0].diff).toContain('+const newVal = 2')
    })

    it('reads an edit_file call with the input names the tool has now (oldText, newText, edits)', () => {
        const messages: Message[] = [
            {
                id: 'm-new-names',
                role: 'assistant',
                content: '',
                blocks: [
                    {
                        type: 'command',
                        toolCallId: 'e1',
                        toolName: 'edit_file',
                        toolInput: {
                            path: 'src/App.tsx',
                            oldText: 'const oldVal = 1',
                            newText: 'const newVal = 2',
                        },
                        status: 'success',
                    },
                    {
                        type: 'command',
                        toolCallId: 'e2',
                        toolName: 'edit_file',
                        toolInput: {
                            path: 'src/config.ts',
                            edits: [
                                { oldText: 'debug: false', newText: 'debug: true' },
                                { oldText: 'port = 3000', newText: 'port = 8080' },
                            ],
                        },
                        status: 'success',
                    },
                ],
            },
        ]

        const diffs = extractSessionFileDiffs(messages)
        expect(diffs).toHaveLength(2)
        const app = diffs.find((d) => d.filePath === 'src/App.tsx')!
        expect(app.diff).toContain('-const oldVal = 1')
        expect(app.diff).toContain('+const newVal = 2')
        const config = diffs.find((d) => d.filePath === 'src/config.ts')!
        expect(config.diff).toContain('-debug: false')
        expect(config.diff).toContain('+debug: true')
        expect(config.diff).toContain('-port = 3000')
        expect(config.diff).toContain('+port = 8080')
    })

    it('extracts diffs from write_file with /workspace prefix and normalizes paths', () => {
        const messages: Message[] = [
            {
                id: 'm3',
                role: 'assistant',
                content: 'Creating main entrypoint',
                blocks: [
                    {
                        type: 'command',
                        toolCallId: 't2',
                        toolName: 'write_file',
                        toolInput: {
                            filePath: '/workspace/src/main.ts',
                            content:
                                'import { createApp } from "./app"\ncreateApp().mount("#root")',
                        },
                        status: 'success',
                    },
                ],
            },
        ]

        const diffs = extractSessionFileDiffs(messages)
        expect(diffs).toHaveLength(1)
        expect(diffs[0].filePath).toBe('/workspace/src/main.ts')
        expect(diffs[0].action).toBe('created')
        expect(diffs[0].additions).toBe(2)
        expect(diffs[0].deletions).toBe(0)
    })

    describe('Ticket #399: Real-time file changes and diff viewer without mock fallbacks', () => {
        it('returns empty array when messages have no file changes, ensuring no mock fallbacks', () => {
            const messages: Message[] = [
                {
                    id: 'm-empty',
                    role: 'assistant',
                    content: 'Hello, how can I help you today?',
                },
            ]

            const diffs = extractSessionFileDiffs(messages)
            expect(diffs).toHaveLength(0)
        })

        it('accurately parses line structures without mock counts', () => {
            const messages: Message[] = [
                {
                    id: 'm-lines',
                    role: 'assistant',
                    content: '',
                    blocks: [
                        {
                            type: 'file_change',
                            filePath: 'src/utils.ts',
                            action: 'modified',
                            diff: '@@ -10,3 +10,4 @@\n context line\n-deleted line\n+added line 1\n+added line 2',
                        },
                    ],
                },
            ]

            const diffs = extractSessionFileDiffs(messages)
            expect(diffs).toHaveLength(1)
            expect(diffs[0].additions).toBe(2)
            expect(diffs[0].deletions).toBe(1)
            // the @@ line is a hunk row (G2-B), the line range only
            expect(diffs[0].lines).toHaveLength(5)
            expect(diffs[0].lines[0]).toEqual({
                type: 'hunk',
                content: '@@ -10,3 +10,4 @@',
                oldStart: 10,
                newStart: 10,
            })
            expect(diffs[0].lines[1].type).toBe('context')
            expect(diffs[0].lines[1].oldLine).toBe(10)
            expect(diffs[0].lines[2].type).toBe('deleted')
            expect(diffs[0].lines[3].type).toBe('added')
            expect(diffs[0].lines[4].type).toBe('added')
        })
    })

    describe('Ticket #586: Native Git Diff & Sandbox Status for Changes Workspace', () => {
        it('prefers native git diff string when provided over message regex heuristics', () => {
            const rawGitDiff = `diff --git a/src/server.ts b/src/server.ts
index 100..200 100644
--- a/src/server.ts
+++ b/src/server.ts
@@ -1,3 +1,4 @@
 import express from 'express'
+const app = express()
-export default {}
+export default app`

            const diffs = extractSessionFileDiffs([], rawGitDiff)
            expect(diffs).toHaveLength(1)
            expect(diffs[0].filePath).toBe('src/server.ts')
            expect(diffs[0].action).toBe('modified')
            expect(diffs[0].additions).toBe(2)
            expect(diffs[0].deletions).toBe(1)
        })
    })
})
