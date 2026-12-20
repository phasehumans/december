import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'

if (!globalThis.document) {
    GlobalRegistrator.register()
}

const { useAppStore } = await import('../src/app/store')
const { generationAPI, getSharedSocket } = await import('../src/features/generation/api/generation')
const { parseUnifiedGitDiff } = await import('../src/features/preview/utils/diffParser')

// the socket stays in the room of every session the user opened. the server names the
// session of each event: the run of one session must not end, or write over, another
describe('events of another session on a stream', () => {
    const SESSION_A = 'switch-a'
    const SESSION_B = 'switch-b'
    let abort: AbortController
    let ended: boolean
    let seen: string[]

    const fire = (event: unknown) => {
        const socket = getSharedSocket()
        for (const listener of [...socket.listeners('agent_event')]) (listener as any)(event)
    }

    beforeEach(() => {
        const socket = getSharedSocket()
        Object.defineProperty(socket, 'connected', { get: () => true, configurable: true })
        socket.emit = mock(() => socket) as any
        useAppStore.setState({ activeProjectId: SESSION_A, gitDiff: null } as any)
        abort = new AbortController()
        ended = false
        seen = []
        void generationAPI
            .listenToSessionStream(
                SESSION_A,
                (event) => {
                    if (event.type !== 'connected') seen.push(event.type)
                },
                abort.signal
            )
            .then(() => {
                ended = true
            })
            .catch(() => {
                // Intentionally swallowed: the test ends the stream with an abort
            })
    })

    afterEach(() => {
        abort.abort()
        getSharedSocket().off('agent_event')
        useAppStore.setState({ activeProjectId: null, gitDiff: null } as any)
    })

    test('the end of another run does not end this stream', async () => {
        fire({ type: 'AgentEnd', stopped: true, sessionId: SESSION_B })
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(ended).toBe(false)
        expect(seen).toEqual([])

        fire({ type: 'AgentEnd', sessionId: SESSION_A })
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(ended).toBe(true)
    })

    test('the diff of another session is not put on the Changes tab', () => {
        fire({ type: 'GitDiffUpdate', sessionId: SESSION_B, gitDiff: 'diff --git a/b b/b\n' })
        expect(useAppStore.getState().gitDiff).toBeNull()
        fire({ type: 'GitDiffUpdate', sessionId: SESSION_A, gitDiff: 'diff --git a/a b/a\n' })
        expect(useAppStore.getState().gitDiff).toBe('diff --git a/a b/a\n')
    })

    test('a run that goes on after a switch keeps its diff off the session on screen', () => {
        useAppStore.setState({ activeProjectId: SESSION_B } as any)
        fire({ type: 'GitDiffUpdate', sessionId: SESSION_A, gitDiff: 'diff --git a/a b/a\n' })
        expect(useAppStore.getState().gitDiff).toBeNull()
        // the chat of A still hears its own run
        expect(seen).toEqual(['GitDiffUpdate'])
    })
})

describe('the rows the worker leaves out of the diff', () => {
    test('a large file, a binary file and a folder of new files', () => {
        const files = parseUnifiedGitDiff(
            [
                'diff --git a/src/a.ts b/src/a.ts',
                '@@ -1 +1 @@',
                '-x',
                '+y',
                'diff --git a/big.json b/big.json',
                'new file mode 100644',
                '# december: large +4000 -0',
                'diff --git a/img.png b/img.png',
                '# december: binary +0 -0',
                'diff --git a/data/rows/ b/data/rows/',
                'new file mode 100644',
                '# december: folder 4212 +9000 -0',
                '',
            ].join('\n')
        )

        expect(files.map((file) => file.filePath)).toEqual([
            'src/a.ts',
            'big.json',
            'img.png',
            'data/rows/',
        ])
        expect(files[0].omitted).toBeUndefined()
        expect(files[1]).toMatchObject({
            omitted: 'large',
            action: 'created',
            additions: 4000,
            lines: [],
        })
        expect(files[2]).toMatchObject({ omitted: 'large', binary: true })
        expect(files[3]).toMatchObject({
            omitted: 'folder',
            folderFiles: 4212,
            additions: 9000,
            directory: 'data',
            fileName: 'rows/',
            action: 'created',
        })
    })
})
