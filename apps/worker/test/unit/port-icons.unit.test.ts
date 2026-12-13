import { describe, expect, it } from 'bun:test'

import {
    PORT_ICON_SCRIPT,
    buildPortIconCommand,
    portIconChanges,
    syncPortIcons,
} from '../../src/port-icons'

const fakeSandbox = (sandboxId: string, fail = false) => {
    const commands: string[] = []
    return {
        commands,
        sandbox: {
            sandboxId,
            commands: {
                run: async (command: string) => {
                    commands.push(command)
                    if (fail) throw new Error('sandbox is gone')
                    return { exitCode: 0, stdout: '' }
                },
            },
        },
    }
}

describe('port icons (HS7-B)', () => {
    it('adds new ports and removes stopped ones', () => {
        expect(portIconChanges({ known: [3000, 8080], ports: [8080, 5173] })).toEqual({
            add: [5173],
            remove: [3000],
        })
        expect(portIconChanges({ known: [], ports: [0, 70000, 3000] })).toEqual({
            add: [3000],
            remove: [],
        })
    })

    it('does nothing when the template has no script, and never fails', () => {
        expect(buildPortIconCommand({ add: [], remove: [] })).toBeNull()
        const command = buildPortIconCommand({ add: [5173], remove: [3000] })
        expect(command).toBe(
            `[ -x ${PORT_ICON_SCRIPT} ] || exit 0; ${PORT_ICON_SCRIPT} remove 3000 >/dev/null 2>&1; ${PORT_ICON_SCRIPT} add 5173 >/dev/null 2>&1; exit 0`
        )
    })

    it('runs only the changes, per sandbox', async () => {
        const session = `session-icons-${Date.now()}`
        const first = fakeSandbox('sbx-1')

        await syncPortIcons({ sessionId: session, sandbox: first.sandbox, ports: [3000] })
        await syncPortIcons({ sessionId: session, sandbox: first.sandbox, ports: [3000] })
        await syncPortIcons({ sessionId: session, sandbox: first.sandbox, ports: [] })
        expect(first.commands).toHaveLength(2)
        expect(first.commands[0]).toContain('add 3000')
        expect(first.commands[1]).toContain('remove 3000')

        // a new sandbox of the session has no icons yet
        await syncPortIcons({ sessionId: session, sandbox: first.sandbox, ports: [4000] })
        const second = fakeSandbox('sbx-2')
        await syncPortIcons({ sessionId: session, sandbox: second.sandbox, ports: [4000] })
        expect(second.commands).toHaveLength(1)
        expect(second.commands[0]).toContain('add 4000')
    })

    it('swallows a failure and tries again next time', async () => {
        const session = `session-icons-fail-${Date.now()}`
        const broken = fakeSandbox('sbx-broken', true)
        await syncPortIcons({ sessionId: session, sandbox: broken.sandbox, ports: [3000] })
        await syncPortIcons({ sessionId: session, sandbox: broken.sandbox, ports: [3000] })
        expect(broken.commands).toHaveLength(2)
    })
})
